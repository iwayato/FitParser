import {
    Dialog,
    CloseButton,
    Portal,
    HStack,
    Box,
    Text,
    VStack,
    Stat,
    SimpleGrid,
    Badge,
} from "@chakra-ui/react";
import {
    BarChart,
    Bar,
    LineChart,
    Line,
    XAxis,
    YAxis,
    Tooltip,
    ResponsiveContainer,
    CartesianGrid,
} from "recharts";
import {
    format, startOfWeek, startOfMonth, addWeeks, addMonths, subDays, startOfYear, differenceInCalendarDays,
} from "date-fns";
import { useMemo, useState } from "react";
import { SegmentedControl } from "./ui/segmented-control";
import { fmtNumber, splitDuration } from "../utils/format";

const PERIODS = [
    { value: "7d", label: "7 days", range: (now) => [subDays(now, 7), now] },
    { value: "30d", label: "30 days", range: (now) => [subDays(now, 30), now] },
    { value: "ytd", label: "This year", range: (now) => [startOfYear(now), now] },
    { value: "365d", label: "12 months", range: (now) => [subDays(now, 365), now] },
    { value: "all", label: "All time", range: (now, first) => [first ?? subDays(now, 365), now] },
];

// kind: how a group of rides combines (sum, distance-weighted speed, or max)
const METRICS = [
    { value: "distance", label: "Distance", unit: "km", kind: "sum", get: (s) => s.totalDistance || 0, decimals: 1 },
    { value: "hours", label: "Time", unit: "h", kind: "sum", get: (s) => (s.totalMovingTime || 0) / 3600, decimals: 1 },
    { value: "rides", label: "Rides", unit: "", kind: "sum", get: () => 1, decimals: 0, groupedOnly: true },
    { value: "avgSpeed", label: "Avg speed", unit: "km/h", kind: "speed", decimals: 1 },
    { value: "maxSpeed", label: "Max speed", unit: "km/h", kind: "max", get: (s) => s.maxSpeed || 0, decimals: 1 },
    { value: "ascent", label: "Ascent", unit: "m", kind: "sum", get: (s) => (s.totalAscent > 0 ? s.totalAscent : 0), decimals: 0 },
    { value: "calories", label: "Calories", unit: "kcal", kind: "sum", get: (s) => s.totalCalories || 0, decimals: 0 },
];

const GROUPINGS = {
    ride: { label: "per ride" },
    week: { label: "per week", start: (d) => startOfWeek(d, { weekStartsOn: 1 }), next: (d) => addWeeks(d, 1), fmt: "d MMM" },
    month: { label: "per month", start: startOfMonth, next: (d) => addMonths(d, 1), fmt: "MMM yy" },
};

/** Short ranges show each ride; longer ones are grouped so the chart stays readable. */
const groupingFor = (from, to) => {
    const days = differenceInCalendarDays(to, from);
    if (days <= 31) return "ride";
    if (days <= 400) return "week";
    return "month";
};

function totals(rides) {
    const distance = rides.reduce((a, s) => a + (s.totalDistance || 0), 0);
    const seconds = rides.reduce((a, s) => a + (s.totalMovingTime || 0), 0);
    return { rides: rides.length, distance, seconds, avgSpeed: seconds > 0 ? distance / (seconds / 3600) : 0 };
}

function metricValue(metric, rides) {
    if (metric.kind === "speed") return totals(rides).avgSpeed;
    if (metric.kind === "max") return Math.max(0, ...rides.map(metric.get));
    return rides.reduce((a, s) => a + metric.get(s), 0);
}

function buildSeries(rides, metric, grouping, from, to) {
    const round = (v) => Math.round(v * 10 ** metric.decimals) / 10 ** metric.decimals;
    if (grouping === "ride") {
        return rides.map(s => ({ label: format(new Date(s.startTime), "dd/MM"), value: round(metricValue(metric, [s])) }));
    }
    const g = GROUPINGS[grouping];
    const buckets = new Map();
    // Empty weeks/months stay in the chart as zeros: gaps are information too
    for (let d = g.start(from); d <= to; d = g.next(d)) buckets.set(d.getTime(), []);
    for (const s of rides) {
        const key = g.start(new Date(s.startTime)).getTime();
        if (buckets.has(key)) buckets.get(key).push(s);
    }
    return [...buckets].map(([key, group]) => ({
        label: format(new Date(key), g.fmt),
        value: group.length ? round(metricValue(metric, group)) : (metric.kind === "sum" ? 0 : null),
    }));
}

const tooltipStyle = {
    contentStyle: {
        background: "var(--chakra-colors-bg-panel)",
        border: "1px solid var(--chakra-colors-border)",
        borderRadius: 8,
        fontSize: 12,
    },
    labelStyle: { color: "var(--chakra-colors-fg-muted)" },
    itemStyle: { color: "var(--chakra-colors-fg)" },
    cursor: { fill: "var(--chakra-colors-bg-muted)" },
};

const axisProps = {
    tick: { fill: "var(--chakra-colors-fg-muted)", fontSize: 12 },
    stroke: "var(--chakra-colors-border)",
};

const ChangeBadge = ({ current, previous }) => {
    if (!previous) return null;
    const pct = Math.round(((current - previous) / previous) * 100);
    return (
        <Badge size="sm" colorPalette={pct > 0 ? "green" : pct < 0 ? "orange" : "gray"}>
            {pct > 0 ? "+" : ""}{pct}%
        </Badge>
    );
};

const StatCard = ({ label, children, help }) => (
    <Stat.Root borderWidth="1px" rounded="lg" p={3}>
        <Stat.Label>{label}</Stat.Label>
        <Stat.ValueText alignItems="baseline">{children}</Stat.ValueText>
        {help && <Box mt={1}>{help}</Box>}
    </Stat.Root>
);

const TimeBasedAnalysisDialog = ({ routes, open, onOpenChange }) => {
    const [period, setPeriod] = useState("30d");
    const [metricKey, setMetricKey] = useState("distance");

    const sorted = useMemo(
        () => routes.map(r => r.summary).filter(s => s?.startTime).sort((a, b) => new Date(a.startTime) - new Date(b.startTime)),
        [routes]
    );

    const view = useMemo(() => {
        const now = new Date();
        const first = sorted.length ? new Date(sorted[0].startTime) : null;
        const [from, to] = PERIODS.find(p => p.value === period).range(now, first);
        const inRange = (a, b) => sorted.filter(s => { const t = new Date(s.startTime); return t >= a && t <= b; });
        const rides = inRange(from, to);
        // Same-length period right before, for the comparison badges
        const span = to - from;
        const previous = period === "all" ? null : totals(inRange(new Date(from - span), new Date(from.getTime() - 1)));
        return { from, to, rides, current: totals(rides), previous, grouping: groupingFor(from, to) };
    }, [sorted, period]);

    const metrics = METRICS.filter(m => !(m.groupedOnly && view.grouping === "ride"));
    const metric = metrics.find(m => m.value === metricKey) ?? metrics[0];
    const series = useMemo(() => {
        const m = METRICS.find(x => x.value === metricKey && !(x.groupedOnly && view.grouping === "ride")) ?? METRICS[0];
        return buildSeries(view.rides, m, view.grouping, view.from, view.to);
    }, [view, metricKey]);

    const { current, previous } = view;
    const time = splitDuration(current.seconds);
    const isLine = metric.kind !== "sum";
    const color = "var(--chakra-colors-teal-500)";
    const unitSuffix = metric.unit ? ` ${metric.unit}` : "";

    return (
        <Dialog.Root size="full" open={open} onOpenChange={onOpenChange} lazyMount unmountOnExit>
            <Portal>
                <Dialog.Positioner>
                    <Dialog.Content>
                        <Dialog.Header borderBottomWidth="1px" py={3} display="flex" alignItems="center" justifyContent="space-between" gap={3}>
                            <Dialog.Title>Training over time</Dialog.Title>
                            <Dialog.CloseTrigger asChild position="static">
                                <CloseButton size="sm" />
                            </Dialog.CloseTrigger>
                        </Dialog.Header>
                        <Dialog.Body py={5}>
                            <VStack align="stretch" gap={5} maxW="6xl" mx="auto">
                                <Box overflowX="auto" pb={1}>
                                    <SegmentedControl
                                        size="sm"
                                        value={period}
                                        onValueChange={(e) => setPeriod(e.value)}
                                        items={PERIODS.map(p => ({ value: p.value, label: p.label }))}
                                    />
                                </Box>

                                <SimpleGrid columns={{ base: 2, md: 4 }} gap={3}>
                                    <StatCard label="Rides" help={<ChangeBadge current={current.rides} previous={previous?.rides} />}>
                                        {current.rides}
                                    </StatCard>
                                    <StatCard label="Distance" help={<ChangeBadge current={current.distance} previous={previous?.distance} />}>
                                        {fmtNumber(current.distance, 1)} <Stat.ValueUnit>km</Stat.ValueUnit>
                                    </StatCard>
                                    <StatCard label="Moving time" help={<ChangeBadge current={current.seconds} previous={previous?.seconds} />}>
                                        {time.hours}<Stat.ValueUnit>h</Stat.ValueUnit> {time.minutes}<Stat.ValueUnit>min</Stat.ValueUnit>
                                    </StatCard>
                                    <StatCard label="Avg speed">
                                        {current.avgSpeed > 0 ? fmtNumber(current.avgSpeed, 1) : "–"} <Stat.ValueUnit>km/h</Stat.ValueUnit>
                                    </StatCard>
                                </SimpleGrid>
                                {previous && (
                                    <Text fontSize="xs" color="fg.subtle" mt={-3}>
                                        Changes compare with the previous {PERIODS.find(p => p.value === period).label.toLowerCase()}.
                                    </Text>
                                )}

                                <Box borderWidth="1px" rounded="lg" p={{ base: 3, md: 4 }}>
                                    <HStack justify="space-between" mb={4} gap={3} wrap="wrap">
                                        <Text fontWeight="semibold">
                                            {metric.label}
                                            <Text as="span" color="fg.muted" fontWeight="normal"> {GROUPINGS[view.grouping].label}</Text>
                                        </Text>
                                        <Box overflowX="auto" maxW="100%">
                                            <SegmentedControl
                                                size="xs"
                                                value={metric.value}
                                                onValueChange={(e) => setMetricKey(e.value)}
                                                items={metrics.map(m => ({ value: m.value, label: m.label }))}
                                            />
                                        </Box>
                                    </HStack>
                                    {view.rides.length === 0 ? (
                                        <VStack h="320px" justify="center" color="fg.muted">
                                            <Text>No rides in this period.</Text>
                                        </VStack>
                                    ) : (
                                        <Box h={{ base: "260px", md: "clamp(280px, calc(100dvh - 460px), 480px)" }}>
                                            <ResponsiveContainer initialDimension={{ width: 1, height: 1 }}>
                                                {isLine ? (
                                                    <LineChart data={series} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                                                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chakra-colors-border)" vertical={false} />
                                                        <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                                                        <YAxis {...axisProps} domain={["auto", "auto"]} width={48} />
                                                        <Tooltip {...tooltipStyle} formatter={(v) => [`${fmtNumber(v, metric.decimals)}${unitSuffix}`, metric.label]} />
                                                        <Line type="monotone" dataKey="value" stroke={color} strokeWidth={2} dot={{ r: 2.5, fill: color }} activeDot={{ r: 5 }} connectNulls />
                                                    </LineChart>
                                                ) : (
                                                    <BarChart data={series} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                                                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chakra-colors-border)" vertical={false} />
                                                        <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                                                        <YAxis {...axisProps} width={48} />
                                                        <Tooltip {...tooltipStyle} formatter={(v) => [`${fmtNumber(v, metric.decimals)}${unitSuffix}`, metric.label]} />
                                                        <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={48} />
                                                    </BarChart>
                                                )}
                                            </ResponsiveContainer>
                                        </Box>
                                    )}
                                </Box>
                            </VStack>
                        </Dialog.Body>
                    </Dialog.Content>
                </Dialog.Positioner>
            </Portal>
        </Dialog.Root>
    );
};

export default TimeBasedAnalysisDialog;
