import {
    Button,
    IconButton,
    VStack,
    HStack,
    SimpleGrid,
    Box,
    Text,
    Dialog,
    CloseButton,
    Portal,
    Stat,
    InputGroup,
    Input,
    Skeleton,
    NativeSelect,
    Kbd,
    useBreakpointValue,
} from "@chakra-ui/react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSameMonth } from "date-fns";
import {
    LuChartLine, LuCalendar, LuBrain, LuUpload, LuDownload, LuRefreshCw, LuSparkles, LuBike, LuDatabase, LuSearchX,
    LuArrowDownWideNarrow, LuArrowUpNarrowWide, LuFileUp, LuFileSpreadsheet, LuFileText,
} from "react-icons/lu";
import { CiImport } from "react-icons/ci";
import { IoSearch } from "react-icons/io5";
import { Toaster, toaster } from "./components/ui/toaster";
import { MenuRoot, MenuTrigger, MenuContent, MenuItem } from "./components/ui/menu";
import { ColorModeButton } from "./components/ui/color-mode";
import { parseFitFile } from "./utils/fitParser";
import { shareRouteImage } from "./utils/routeImageGenerator";
import routeStorage, { routeKey } from "./utils/routeStorage";
import { sortValue, COLUMNS } from "./utils/routeColumns";
import { exportTableExcel, exportTablePdf } from "./utils/tableExport";
import { fmtNumber, fmtDate, splitDuration } from "./utils/format";
import RouteList from "./components/RouteList";
import RouteDetailDialog from "./components/RouteDetailDialog";
import EditRouteDialog from "./components/EditRouteDialog";

// Feature dialogs pull in heavy code (charts, WebLLM, QR, canvas): load each
// one the first time it is opened instead of on startup
const TimeBasedAnalysisDialog = lazy(() => import("./components/TimeBasedAnalysisDialog"));
const CalendarDialog = lazy(() => import("./components/CalendarDialog"));
const AICoachDialog = lazy(() => import("./components/AICoachDialog"));
const SyncDialog = lazy(() => import("./components/SyncDialog"));
const WrappedDialog = lazy(() => import("./components/WrappedDialog"));

const TOOLS = [
    { key: "analysis", label: "Analysis", icon: <LuChartLine /> },
    { key: "calendar", label: "Calendar", icon: <LuCalendar /> },
    { key: "coach", label: "AI Coach", icon: <LuBrain /> },
    { key: "wrapped", label: "Wrapped", icon: <LuSparkles /> },
];

const errorText = (error) => (error instanceof Error ? error.message : String(error));

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Toast summarizing a batch FIT upload. */
function uploadToast({ added, updated, skipped, empty, failed }) {
    const parts = [];
    if (updated) parts.push(`${plural(updated, "existing route")} updated with device data`);
    if (skipped) parts.push(`${plural(skipped, "route")} already uploaded`);
    if (empty.length) parts.push(`no GPS data: ${empty.join(", ")}`);
    if (failed.length) parts.push(`could not read: ${failed.join(", ")}`);
    const title = added ? `${plural(added, "route")} added` : updated ? "Routes updated" : "No new routes";
    const type = failed.length && !added && !updated ? "error" : added || updated ? "success" : "warning";
    return { title, description: parts.join(" · ") || undefined, type, closable: true, duration: 6000 };
}

const StatCard = ({ label, loading, children, help }) => (
    <Stat.Root borderWidth="1px" rounded="lg" p={{ base: 3, md: 4 }} bg="bg.panel">
        <Stat.Label>{label}</Stat.Label>
        <Skeleton loading={loading} minH="8">
            <Stat.ValueText alignItems="baseline" fontVariantNumeric="tabular-nums">{children}</Stat.ValueText>
        </Skeleton>
        {help && !loading && <Stat.HelpText color="fg.muted" fontSize="xs">{help}</Stat.HelpText>}
    </Stat.Root>
);

const EmptyState = ({ icon, title, description, children }) => (
    <VStack flex="1" justify="center" gap={3} py={12} textAlign="center" borderWidth="1px" borderStyle="dashed" rounded="lg" w="100%">
        <Box p={3} rounded="full" bg="bg.muted" color="fg.muted" fontSize="2xl">{icon}</Box>
        <Text fontWeight="semibold" fontSize="lg">{title}</Text>
        <Text color="fg.muted" maxW="md" px={4}>{description}</Text>
        {children && <HStack gap={2} mt={2} wrap="wrap" justify="center">{children}</HStack>}
    </VStack>
);

const App = () => {
    const [routes, setRoutes] = useState(null); // null while loading
    const [uploading, setUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState(null); // { done, total } while reading FIT files
    const [dragging, setDragging] = useState(false);
    const dragDepth = useRef(0);
    const [exporting, setExporting] = useState(false);
    const [importing, setImporting] = useState(false);
    const [sharingId, setSharingId] = useState(null);

    // Route detail / edit / delete
    const [detailRoute, setDetailRoute] = useState(null);
    const [detailOpen, setDetailOpen] = useState(false);
    const [actionRoute, setActionRoute] = useState(null);
    const [editOpen, setEditOpen] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);

    // Feature dialogs: which is open, and which have been opened (stay mounted for their close animation and state)
    const [openTool, setOpenTool] = useState(null);
    const [mountedTools, setMountedTools] = useState(() => new Set());

    const [query, setQuery] = useState("");
    const [sortConfig, setSortConfig] = useState({ key: "startTime", direction: "desc" });

    const fitUploadRef = useRef(null);
    const jsonUploadRef = useRef(null);
    const searchRef = useRef(null);

    const mobile = useBreakpointValue({ base: true, md: false }, { ssr: false });

    const reloadRoutes = useCallback(async () => {
        setRoutes(await routeStorage.getAllRoutes());
    }, []);

    useEffect(() => { reloadRoutes(); }, [reloadRoutes]);

    // "/" focuses the search, like on most sites (not while typing elsewhere)
    useEffect(() => {
        const onKey = (e) => {
            if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
            const t = e.target;
            if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
            if (document.querySelector("[role=dialog][data-state=open], [role=alertdialog][data-state=open]")) return;
            e.preventDefault();
            searchRef.current?.focus();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const allRoutes = useMemo(() => routes ?? [], [routes]);
    const loading = routes === null;
    const hasRoutes = allRoutes.length > 0;

    const stats = useMemo(() => {
        const now = new Date();
        const sum = (rs, key) => rs.reduce((a, r) => a + (r.summary[key] || 0), 0);
        const month = allRoutes.filter(r => isSameMonth(new Date(r.summary.startTime), now));
        return {
            count: allRoutes.length,
            distance: sum(allRoutes, "totalDistance"),
            seconds: sum(allRoutes, "totalMovingTime"),
            calories: sum(allRoutes, "totalCalories"),
            month: { count: month.length, distance: sum(month, "totalDistance"), seconds: sum(month, "totalMovingTime") },
        };
    }, [allRoutes]);

    const visibleRoutes = useMemo(() => {
        const q = query.trim().toLowerCase();
        const filtered = q ? allRoutes.filter(r => r.routeName?.toLowerCase().includes(q)) : allRoutes;
        const dir = sortConfig.direction === "asc" ? 1 : -1;
        return [...filtered].sort((a, b) => {
            const av = sortValue(a, sortConfig.key);
            const bv = sortValue(b, sortConfig.key);
            // Missing values go last whatever the direction
            if (av === null || bv === null) return (av === null) - (bv === null);
            return av < bv ? -dir : av > bv ? dir : 0;
        });
    }, [allRoutes, query, sortConfig]);

    const handleSort = useCallback((key) => {
        setSortConfig(c => ({
            key,
            // Text and dates start ascending/newest-first; numbers start with the largest
            direction: c.key === key ? (c.direction === "asc" ? "desc" : "asc") : key === "routeName" ? "asc" : "desc",
        }));
    }, []);

    const openToolDialog = (key) => {
        setMountedTools(s => (s.has(key) ? s : new Set(s).add(key)));
        setOpenTool(key);
    };
    const toolProps = (key) => ({ open: openTool === key, onOpenChange: ({ open }) => setOpenTool(open ? key : null) });

    // --- Route actions (stable callbacks so list rows can skip re-rendering) ---

    const openRoute = useCallback((route) => {
        setDetailRoute(route);
        setDetailOpen(true);
    }, []);

    const editRoute = useCallback((route) => {
        setActionRoute(route);
        setEditOpen(true);
    }, []);

    const askDeleteRoute = useCallback((route) => {
        setActionRoute(route);
        setDeleteOpen(true);
    }, []);

    const shareRoute = useCallback(async (route) => {
        setSharingId(route.id);
        try {
            const result = await shareRouteImage(route);
            if (result === "copied") toaster.create({ title: "Image copied to clipboard", type: "success", duration: 2500 });
        }
        catch {
            toaster.create({ title: "Could not share the image", type: "error", duration: 3000 });
        }
        finally {
            setSharingId(null);
        }
    }, []);

    const handleDeleteRoute = async () => {
        if (!actionRoute) return;
        setDeleting(true);
        try {
            await routeStorage.deleteRoute(actionRoute.id);
            setRoutes(rs => rs.filter(r => r.id !== actionRoute.id));
            if (detailRoute?.id === actionRoute.id) setDetailOpen(false);
            setDeleteOpen(false);
            toaster.create({ title: "Route deleted", type: "success", duration: 3000 });
        }
        catch (error) {
            toaster.create({ title: "Could not delete the route", description: errorText(error), type: "error", closable: true });
        }
        finally {
            setDeleting(false);
        }
    };

    const handleUpdateRoute = async (changes) => {
        if (!actionRoute) return;
        try {
            await routeStorage.updateRoute(actionRoute.id, changes);
            const updated = await routeStorage.getRouteById(actionRoute.id);
            setRoutes(rs => rs.map(r => (r.id === updated.id ? updated : r)));
            if (detailRoute?.id === updated.id) setDetailRoute(updated);
            setEditOpen(false);
            toaster.create({ title: "Route updated", type: "success", duration: 3000 });
        }
        catch (error) {
            toaster.create({ title: "Could not update the route", description: errorText(error), type: "error", closable: true });
        }
    };

    // --- Data: upload, export, import ---

    const handleFitFiles = async (files) => {
        setUploading(true);
        const result = { added: 0, updated: 0, skipped: 0, empty: [], failed: [] };
        // Index the routes already in memory, so duplicates are detected without re-reading the database
        const index = new Map(allRoutes.map(r => [routeKey(r), r]));
        const list = [...files];
        try {
            for (const [i, file] of list.entries()) {
                setUploadProgress({ done: i, total: list.length });
                try {
                    const data = await parseFitFile(file);
                    if (!data.points.length) {
                        result.empty.push(file.name);
                        continue;
                    }
                    const status = await routeStorage.saveRouteIfNew(data, fmtDate(data.summary.startTime), index);
                    result[status]++;
                }
                catch (error) {
                    console.error(file.name, error);
                    result.failed.push(file.name);
                }
            }
            if (result.added || result.updated) await reloadRoutes();
            toaster.create(uploadToast(result));
        }
        finally {
            setUploading(false);
            setUploadProgress(null);
        }
    };

    // --- Drag and drop: .fit files are uploaded, a .json is imported as a backup ---

    const isFileDrag = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");

    const dropHandlers = {
        onDragEnter: (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            dragDepth.current++;
            setDragging(true);
        },
        onDragOver: (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = uploading || importing ? "none" : "copy";
        },
        onDragLeave: (e) => {
            if (!isFileDrag(e)) return;
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDragging(false);
        },
        onDrop: (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            dragDepth.current = 0;
            setDragging(false);
            if (uploading || importing) return;
            const files = [...e.dataTransfer.files];
            const fit = files.filter(f => /\.fit$/i.test(f.name));
            const json = files.find(f => /\.json$/i.test(f.name));
            if (fit.length) handleFitFiles(fit);
            else if (json) handleImportRoutes(json);
            else toaster.create({ title: "Unsupported file", description: "Drop .fit files or a .json backup.", type: "warning", duration: 4000 });
        },
    };

    const handleExportRoutes = async () => {
        setExporting(true);
        try {
            await routeStorage.exportAllRoutes();
        }
        catch (error) {
            toaster.create({ title: "Could not export routes", description: errorText(error), type: "error", closable: true });
        }
        finally {
            setExporting(false);
        }
    };

    // What the table shows: the routes matching the search, in the current order
    const handleExportTable = async (exportTable) => {
        setExporting(true);
        try {
            await exportTable(visibleRoutes, query.trim());
        }
        catch (error) {
            console.error(error);
            toaster.create({ title: "Could not export the table", description: errorText(error), type: "error", closable: true });
        }
        finally {
            setExporting(false);
        }
    };

    const handleImportRoutes = async (file) => {
        setImporting(true);
        try {
            const added = await routeStorage.importRoutes(file);
            if (added > 0) await reloadRoutes();
            toaster.create(added > 0
                ? { title: `${plural(added, "route")} imported`, type: "success", duration: 5000 }
                : { title: "No new routes", description: "Every route in the file was already here.", type: "warning", duration: 5000 });
        }
        catch (error) {
            toaster.create({ title: "Could not import the file", description: errorText(error), type: "error", closable: true });
        }
        finally {
            setImporting(false);
        }
    };

    const movingTime = splitDuration(stats.seconds);
    const monthTime = splitDuration(stats.month.seconds);

    return (
        <VStack h="100dvh" overflow="hidden" gap={0} align="stretch" position="relative" {...dropHandlers}>
            {dragging && (
                <VStack
                    position="absolute"
                    inset={3}
                    zIndex="overlay"
                    justify="center"
                    gap={2}
                    rounded="xl"
                    borderWidth="2px"
                    borderStyle="dashed"
                    borderColor="teal.solid"
                    bg="bg/90"
                    backdropFilter="blur(2px)"
                    pointerEvents="none"
                >
                    <Box fontSize="3xl" color="teal.fg"><LuFileUp /></Box>
                    <Text fontWeight="semibold" fontSize="lg">Drop to add your rides</Text>
                    <Text color="fg.muted" fontSize="sm">.fit files from your device, or a .json backup</Text>
                </VStack>
            )}
            {/* Hidden file inputs, triggered from the header */}
            {/* The value is cleared after each pick, so choosing the same file again still works */}
            <input
                ref={fitUploadRef}
                type="file"
                accept=".fit"
                multiple
                hidden
                onChange={(e) => {
                    const files = [...e.target.files];
                    e.target.value = "";
                    if (files.length) handleFitFiles(files);
                }}
            />
            <input
                ref={jsonUploadRef}
                type="file"
                accept=".json"
                hidden
                onChange={(e) => {
                    const file = e.target.files[0];
                    e.target.value = "";
                    if (file) handleImportRoutes(file);
                }}
            />

            {/* Header */}
            <HStack as="header" justify="space-between" px={{ base: 3, md: 8 }} py={3} borderBottomWidth="1px" gap={3}>
                <HStack gap={2} minW={0}>
                    <Box p={1.5} rounded="md" bg="teal.solid" color="teal.contrast"><LuBike /></Box>
                    <Text as="h1" fontWeight="bold" fontSize={{ base: "md", md: "lg" }} truncate>My Bike Routes</Text>
                </HStack>
                <HStack gap={1}>
                    <ColorModeButton />
                    <MenuRoot positioning={{ placement: "bottom-end" }}>
                        <MenuTrigger asChild>
                            <Button size="sm" variant="ghost" loading={exporting || importing} aria-label="Data">
                                <LuDatabase /> <Box as="span" display={{ base: "none", sm: "inline" }}>Data</Box>
                            </Button>
                        </MenuTrigger>
                        <MenuContent>
                            <MenuItem value="export-excel" disabled={!visibleRoutes.length} onClick={() => handleExportTable(exportTableExcel)}>
                                <LuFileSpreadsheet /> Export table to Excel (.xlsx)
                            </MenuItem>
                            <MenuItem value="export-pdf" disabled={!visibleRoutes.length} onClick={() => handleExportTable(exportTablePdf)}>
                                <LuFileText /> Export table to PDF
                            </MenuItem>
                            <MenuItem value="export" disabled={!hasRoutes} onClick={handleExportRoutes}>
                                <LuDownload /> Export backup (.json)
                            </MenuItem>
                            <MenuItem value="import" onClick={() => jsonUploadRef.current?.click()}>
                                <CiImport /> Import backup
                            </MenuItem>
                            <MenuItem value="sync" onClick={() => openToolDialog("sync")}>
                                <LuRefreshCw /> Sync with another device
                            </MenuItem>
                        </MenuContent>
                    </MenuRoot>
                    <Button size="sm" colorPalette="teal" loading={uploading} loadingText={uploadProgress?.total > 1 ? `Reading ${uploadProgress.done + 1}/${uploadProgress.total}` : "Uploading"} onClick={() => fitUploadRef.current?.click()}>
                        <LuUpload /> <Box as="span" display={{ base: "none", sm: "inline" }}>Upload FIT</Box>
                    </Button>
                </HStack>
            </HStack>

            <VStack flex="1" minH="0" gap={4} px={{ base: 3, md: 8 }} pt={{ base: 3, md: 5 }} pb={{ base: 0, md: 6 }} align="stretch">
                {/* Totals */}
                <SimpleGrid columns={{ base: 2, md: 4 }} gap={{ base: 2, md: 3 }}>
                    <StatCard label="Routes" loading={loading} help={stats.month.count ? `${stats.month.count} this month` : undefined}>
                        {fmtNumber(stats.count)}
                    </StatCard>
                    <StatCard label="Distance" loading={loading} help={stats.month.distance ? `${fmtNumber(stats.month.distance)} km this month` : undefined}>
                        {fmtNumber(stats.distance)} <Stat.ValueUnit>km</Stat.ValueUnit>
                    </StatCard>
                    <StatCard label="Moving time" loading={loading} help={stats.month.seconds ? `${monthTime.hours} h ${monthTime.minutes} min this month` : undefined}>
                        {fmtNumber(movingTime.hours)}<Stat.ValueUnit>h</Stat.ValueUnit> {movingTime.minutes}<Stat.ValueUnit>min</Stat.ValueUnit>
                    </StatCard>
                    <StatCard label="Calories" loading={loading}>
                        {fmtNumber(stats.calories)} <Stat.ValueUnit>kcal</Stat.ValueUnit>
                    </StatCard>
                </SimpleGrid>

                {/* Search + tools */}
                <Box display="flex" flexDirection={{ base: "column", md: "row" }} gap={2} alignItems={{ md: "center" }}>
                    <InputGroup
                        flex={{ md: "0 1 320px" }}
                        startElement={<IoSearch />}
                        endElement={query ? (
                            <CloseButton size="xs" me="-2" aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }} />
                        ) : mobile ? undefined : <Kbd size="sm">/</Kbd>}
                    >
                        <Input
                            ref={searchRef}
                            size="sm"
                            placeholder="Search routes"
                            disabled={!hasRoutes}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }}
                        />
                    </InputGroup>
                    {/* Cards have no column headers: sort from here on mobile */}
                    {mobile && hasRoutes && (
                        <HStack gap={2}>
                            <NativeSelect.Root size="sm" flex="1">
                                <NativeSelect.Field
                                    aria-label="Sort routes by"
                                    value={sortConfig.key}
                                    onChange={(e) => setSortConfig(c => ({ ...c, key: e.target.value }))}
                                >
                                    {COLUMNS.map(col => <option key={col.key} value={col.key}>Sort by {(col.sortLabel ?? col.label).toLowerCase()}</option>)}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                            <IconButton
                                size="sm"
                                variant="outline"
                                aria-label={sortConfig.direction === "asc" ? "Ascending: switch to descending" : "Descending: switch to ascending"}
                                onClick={() => setSortConfig(c => ({ ...c, direction: c.direction === "asc" ? "desc" : "asc" }))}
                            >
                                {sortConfig.direction === "asc" ? <LuArrowUpNarrowWide /> : <LuArrowDownWideNarrow />}
                            </IconButton>
                        </HStack>
                    )}
                    <HStack gap={2} ms={{ md: "auto" }} overflowX="auto" flexShrink={0} pb={{ base: 1, md: 0 }}>
                        {TOOLS.map(({ key, label, icon }) => (
                            <Button key={key} size="sm" variant="outline" flexShrink={0} disabled={!hasRoutes} onClick={() => openToolDialog(key)}>
                                {icon} {label}
                            </Button>
                        ))}
                    </HStack>
                </Box>

                {/* Routes */}
                {loading ? (
                    <VStack gap={2} align="stretch">
                        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} h={mobile ? "84px" : "36px"} rounded="md" />)}
                    </VStack>
                ) : !hasRoutes ? (
                    <EmptyState
                        icon={<LuBike />}
                        title="No routes yet"
                        description="Upload or drag here the .fit files from your bike computer or watch, or import a backup. Everything stays in this browser."
                    >
                        <Button colorPalette="teal" loading={uploading} onClick={() => fitUploadRef.current?.click()}><LuUpload /> Upload FIT files</Button>
                        <Button variant="outline" loading={importing} onClick={() => jsonUploadRef.current?.click()}><CiImport /> Import backup</Button>
                    </EmptyState>
                ) : visibleRoutes.length === 0 ? (
                    <EmptyState icon={<LuSearchX />} title="No matching routes" description={`Nothing matches "${query}".`}>
                        <Button variant="outline" size="sm" onClick={() => setQuery("")}>Clear search</Button>
                    </EmptyState>
                ) : (
                    <RouteList
                        mobile={mobile}
                        routes={visibleRoutes}
                        sortConfig={sortConfig}
                        onSort={handleSort}
                        sharingId={sharingId}
                        onOpen={openRoute}
                        onShare={shareRoute}
                        onEdit={editRoute}
                        onDelete={askDeleteRoute}
                    />
                )}
            </VStack>

            <RouteDetailDialog
                route={detailRoute}
                open={detailOpen}
                onClose={() => setDetailOpen(false)}
                onShare={shareRoute}
                onEdit={editRoute}
                sharing={sharingId === detailRoute?.id}
            />

            {/* One Suspense per dialog: a shared one would hide (and re-run the effects of) the
                dialogs already open while another one's code loads */}
            {mountedTools.has("analysis") && (
                <Suspense fallback={null}><TimeBasedAnalysisDialog routes={allRoutes} {...toolProps("analysis")} /></Suspense>
            )}
            {mountedTools.has("calendar") && (
                <Suspense fallback={null}><CalendarDialog routes={allRoutes} onOpenRoute={openRoute} {...toolProps("calendar")} /></Suspense>
            )}
            {mountedTools.has("coach") && (
                <Suspense fallback={null}><AICoachDialog routes={allRoutes} {...toolProps("coach")} /></Suspense>
            )}
            {mountedTools.has("wrapped") && (
                <Suspense fallback={null}><WrappedDialog routes={allRoutes} {...toolProps("wrapped")} /></Suspense>
            )}
            {mountedTools.has("sync") && (
                <Suspense fallback={null}>
                    <SyncDialog open={openTool === "sync"} onClose={() => setOpenTool(null)} onSyncDone={reloadRoutes} />
                </Suspense>
            )}

            <EditRouteDialog
                route={actionRoute}
                open={editOpen}
                onOpenChange={({ open }) => setEditOpen(open)}
                onSave={handleUpdateRoute}
            />

            <Dialog.Root role="alertdialog" placement="center" open={deleteOpen} onOpenChange={({ open }) => setDeleteOpen(open)}>
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content mx={4}>
                            <Dialog.Header>
                                <Dialog.Title>Delete this route?</Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Text color="fg.muted">
                                    <Text as="span" fontWeight="semibold" color="fg">{actionRoute?.routeName}</Text> will be removed from this browser. This can't be undone.
                                </Text>
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Dialog.ActionTrigger asChild>
                                    <Button variant="outline">Cancel</Button>
                                </Dialog.ActionTrigger>
                                <Button colorPalette="red" loading={deleting} onClick={handleDeleteRoute}>Delete</Button>
                            </Dialog.Footer>
                        </Dialog.Content>
                    </Dialog.Positioner>
                </Portal>
            </Dialog.Root>

            <Toaster />
        </VStack>
    );
};

export default App;
