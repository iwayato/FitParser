import { memo } from "react";
import { Box, HStack, IconButton, Table, Text, VStack } from "@chakra-ui/react";
import { LuEllipsis, LuArrowUp, LuArrowDown, LuArrowUpDown } from "react-icons/lu";
import { MdEdit, MdDelete } from "react-icons/md";
import { IoShareSocialOutline } from "react-icons/io5";
import { MenuRoot, MenuTrigger, MenuContent, MenuItem, MenuSeparator } from "./ui/menu";
import { fmtNumber, fmtClock, fmtDate, fmtDateTime } from "../utils/format";
import { COLUMNS } from "../utils/routeColumns";

const displayFor = (col) => (col.hideBelow ? { base: "none", [col.hideBelow]: "table-cell" } : undefined);

const RouteActions = ({ route, sharing, onShare, onEdit, onDelete }) => (
    <MenuRoot positioning={{ placement: "bottom-end" }}>
        <MenuTrigger asChild>
            <IconButton
                size="xs"
                variant="ghost"
                aria-label={`Actions for ${route.routeName}`}
                loading={sharing}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
            >
                <LuEllipsis />
            </IconButton>
        </MenuTrigger>
        <MenuContent onClick={(e) => e.stopPropagation()}>
            <MenuItem value="share" onClick={() => onShare(route)}>
                <IoShareSocialOutline /> Share image
            </MenuItem>
            <MenuItem value="edit" onClick={() => onEdit(route)}>
                <MdEdit /> Edit
            </MenuItem>
            <MenuSeparator />
            <MenuItem value="delete" color="fg.error" onClick={() => onDelete(route)}>
                <MdDelete /> Delete
            </MenuItem>
        </MenuContent>
    </MenuRoot>
);

const SortIndicator = ({ active, direction }) => {
    if (!active) return <Box as="span" opacity={0.3}><LuArrowUpDown /></Box>;
    return direction === "asc" ? <LuArrowUp /> : <LuArrowDown />;
};

// Opening a route from the keyboard, like a button
const activateOnKey = (fn) => (e) => {
    if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fn();
    }
};

const TableRow = memo(function TableRow({ route, sharing, onOpen, ...actions }) {
    return (
        <Table.Row
            cursor="pointer"
            tabIndex={0}
            _hover={{ bg: "bg.muted" }}
            _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing", outlineOffset: "-2px" }}
            onClick={() => onOpen(route)}
            onKeyDown={activateOnKey(() => onOpen(route))}
        >
            {COLUMNS.map(col => (
                <Table.Cell
                    key={col.key}
                    display={displayFor(col)}
                    textAlign={col.align === "start" ? "start" : "end"}
                    fontVariantNumeric="tabular-nums"
                    whiteSpace="nowrap"
                    fontWeight={col.key === "routeName" ? "medium" : undefined}
                    color={col.key === "startTime" ? "fg.muted" : undefined}
                    maxW={col.key === "routeName" ? "280px" : undefined}
                    overflow="hidden"
                    textOverflow="ellipsis"
                >
                    {col.render ? col.render(route) : route[col.key]}
                </Table.Cell>
            ))}
            <Table.Cell textAlign="end" w="1px">
                <RouteActions route={route} sharing={sharing} {...actions} />
            </Table.Cell>
        </Table.Row>
    );
});

const RouteTable = ({ routes, sortConfig, onSort, sharingId, ...handlers }) => (
    <Table.ScrollArea flex="1" minH="0" w="100%" borderWidth="1px" rounded="lg">
        <Table.Root size="sm" stickyHeader interactive={false}>
            <Table.Header>
                <Table.Row bg="bg.subtle">
                    {COLUMNS.map(col => {
                        const active = sortConfig.key === col.key;
                        return (
                            <Table.ColumnHeader
                                key={col.key}
                                display={displayFor(col)}
                                textAlign={col.align === "start" ? "start" : "end"}
                                whiteSpace="nowrap"
                                aria-sort={active ? (sortConfig.direction === "asc" ? "ascending" : "descending") : "none"}
                                p={0}
                            >
                                <Box
                                    as="button"
                                    type="button"
                                    display="inline-flex"
                                    alignItems="center"
                                    gap={1}
                                    w="full"
                                    justifyContent={col.align === "start" ? "flex-start" : "flex-end"}
                                    px={3}
                                    py={2}
                                    fontWeight="semibold"
                                    color={active ? "fg" : "fg.muted"}
                                    _hover={{ color: "fg" }}
                                    onClick={() => onSort(col.key)}
                                >
                                    {col.label}
                                    {col.unit && <Text as="span" fontWeight="normal" color="fg.subtle">{col.unit}</Text>}
                                    <SortIndicator active={active} direction={sortConfig.direction} />
                                </Box>
                            </Table.ColumnHeader>
                        );
                    })}
                    <Table.ColumnHeader w="1px"><Box srOnly>Actions</Box></Table.ColumnHeader>
                </Table.Row>
            </Table.Header>
            <Table.Body>
                {routes.map(route => (
                    <TableRow key={route.id} route={route} sharing={sharingId === route.id} {...handlers} />
                ))}
            </Table.Body>
        </Table.Root>
    </Table.ScrollArea>
);

const Metric = ({ value, unit }) => (
    <Text fontSize="sm" whiteSpace="nowrap">
        <Text as="span" fontWeight="semibold" fontVariantNumeric="tabular-nums">{value}</Text>
        <Text as="span" color="fg.muted"> {unit}</Text>
    </Text>
);

const RouteCard = memo(function RouteCard({ route, sharing, onOpen, ...actions }) {
    const s = route.summary;
    const date = fmtDate(s.startTime);
    return (
        <Box
            w="100%"
            borderWidth="1px"
            rounded="lg"
            p={3}
            cursor="pointer"
            tabIndex={0}
            _active={{ bg: "bg.muted" }}
            onClick={() => onOpen(route)}
            onKeyDown={activateOnKey(() => onOpen(route))}
        >
            <HStack justify="space-between" align="flex-start" gap={2}>
                <VStack align="flex-start" gap={0.5} minW={0}>
                    <Text fontWeight="semibold" fontSize="sm" truncate maxW="100%">{route.routeName}</Text>
                    {/* Routes named after their date don't need the date twice */}
                    {route.routeName !== date && <Text fontSize="xs" color="fg.muted">{fmtDateTime(s.startTime)}</Text>}
                </VStack>
                <RouteActions route={route} sharing={sharing} {...actions} />
            </HStack>
            <HStack gap={4} mt={2} flexWrap="wrap" rowGap={1}>
                <Metric value={fmtNumber(s.totalDistance, 1)} unit="km" />
                <Metric value={fmtClock(s.totalMovingTime)} unit="h" />
                {s.avgSpeed > 0 && <Metric value={fmtNumber(s.avgSpeed, 1)} unit="km/h" />}
                {s.totalAscent > 0 && <Metric value={fmtNumber(s.totalAscent)} unit="m ↑" />}
                {s.avgHeartRate > 0 && <Metric value={s.avgHeartRate} unit="bpm" />}
            </HStack>
        </Box>
    );
});

const RouteCards = ({ routes, sharingId, ...handlers }) => (
    <VStack gap={2} w="100%" overflowY="auto" flex="1" minH="0" pb={4}>
        {routes.map(route => (
            <RouteCard key={route.id} route={route} sharing={sharingId === route.id} {...handlers} />
        ))}
    </VStack>
);

/** Routes as a sortable table (desktop) or as cards (mobile). */
const RouteList = ({ mobile, ...props }) => (mobile ? <RouteCards {...props} /> : <RouteTable {...props} />);

export default RouteList;
