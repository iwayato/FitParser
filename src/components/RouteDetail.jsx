import { useMemo, useState } from "react";
import { Box, HStack, Input, Stat, Text, VStack } from "@chakra-ui/react";
import {
    AreaChart,
    Area,
    XAxis,
    YAxis,
    Tooltip,
    ResponsiveContainer,
    CartesianGrid,
} from "recharts";
import Map from "./Map";
import { SegmentedControl } from "./ui/segmented-control";
import { getChartSeries } from "../utils/fitParser";
import { fmtNumber, fmtClock } from "../utils/format";
import {
    estimatePower,
    canEstimatePower,
    hasMeasuredPower,
    DEFAULT_BIKE_WEIGHT_KG,
    DEFAULT_RIDER_WEIGHT_KG,
} from "../utils/powerEstimator";

const POWER_SETTINGS_KEY = 'powerEstimateSettings';

const loadPowerSettings = () => {
    try {
        return JSON.parse(localStorage.getItem(POWER_SETTINGS_KEY)) ?? {};
    } catch {
        return {};
    }
};

const METRICS = [
    { value: 'altitude', label: 'Elevation', unit: 'm', color: '#16a34a' },
    { value: 'heartRate', label: 'Heart rate', unit: 'bpm', color: '#dc2626' },
    { value: 'cadence', label: 'Cadence', unit: 'rpm', color: '#9333ea' },
    { value: 'speed', label: 'Speed', unit: 'km/h', color: '#2563eb' },
    { value: 'power', label: 'Power', unit: 'W', color: '#ea580c' },
    { value: 'estPower', label: 'Power (est.)', unit: 'W', color: '#ea580c' },
];

const round = (value, decimals = 0) => {
    const f = 10 ** decimals;
    return Math.round(value * f) / f;
};

const has = (value) => value !== undefined && value !== null && value > 0;

const buildStats = (summary, estimate, riderWeight) => {
    const stats = [
        { label: 'Distance', value: fmtNumber(summary.totalDistance, 1), unit: 'km' },
        { label: 'Moving time', value: fmtClock(summary.totalMovingTime), unit: 'h' },
    ];
    if (has(summary.totalTime) && summary.totalTime - summary.totalMovingTime >= 60) {
        stats.push({ label: 'Elapsed', value: fmtClock(summary.totalTime), unit: 'h' });
    }
    if (has(summary.avgSpeed)) stats.push({ label: 'Avg speed', value: fmtNumber(summary.avgSpeed, 1), unit: 'km/h' });
    if (has(summary.maxSpeed)) stats.push({ label: 'Max speed', value: fmtNumber(summary.maxSpeed, 1), unit: 'km/h' });
    if (has(summary.totalAscent)) stats.push({ label: 'Ascent', value: fmtNumber(summary.totalAscent), unit: 'm' });
    if (has(summary.totalDescent)) stats.push({ label: 'Descent', value: fmtNumber(summary.totalDescent), unit: 'm' });
    if (has(summary.avgHeartRate)) {
        stats.push({
            label: 'Heart rate (avg / max)',
            value: `${summary.avgHeartRate} / ${summary.maxHeartRate ?? '–'}`,
            unit: 'bpm',
        });
    }
    if (has(summary.avgCadence)) {
        stats.push({
            label: 'Cadence (avg / max)',
            value: `${summary.avgCadence} / ${summary.maxCadence ?? '–'}`,
            unit: 'rpm',
        });
    }
    if (has(summary.avgPower)) stats.push({ label: 'Avg power', value: summary.avgPower, unit: 'W' });
    if (estimate) {
        stats.push({
            label: 'Power est. (avg / max)',
            value: `~${estimate.avgPower} / ${estimate.maxPower}`,
            unit: 'W',
        });
        stats.push({ label: 'Est. W/kg', value: `~${round(estimate.avgPower / riderWeight, 1)}`, unit: 'W/kg' });
    }
    if (has(summary.totalCalories)) stats.push({ label: 'Calories', value: fmtNumber(summary.totalCalories), unit: 'kcal' });
    if (summary.avgTemperature != null) stats.push({ label: 'Avg temp', value: summary.avgTemperature, unit: '°C' });
    if (has(summary.aerobicTrainingEffect)) {
        stats.push({
            label: 'Training effect (aer / anaer)',
            value: `${fmtNumber(summary.aerobicTrainingEffect, 1)} / ${summary.anaerobicTrainingEffect != null ? fmtNumber(summary.anaerobicTrainingEffect, 1) : '–'}`,
            unit: '',
        });
    }
    return stats;
};

const RouteDetail = ({ route }) => {
    const latLngs = useMemo(() => route.points.map(p => [p.lat, p.lng]), [route.points]);
    const [powerSettings, setPowerSettings] = useState(loadPowerSettings);
    const riderWeight = powerSettings.riderWeight ?? route.summary.riderWeight ?? DEFAULT_RIDER_WEIGHT_KG;
    const bikeWeight = powerSettings.bikeWeight ?? DEFAULT_BIKE_WEIGHT_KG;

    const updatePowerSetting = (key, raw) => {
        const value = parseFloat(raw);
        const next = { ...powerSettings, [key]: value > 0 && value < 300 ? value : undefined };
        setPowerSettings(next);
        localStorage.setItem(POWER_SETTINGS_KEY, JSON.stringify(next));
    };

    // Only estimate when there's no real power meter data and the ride has elevation.
    const estimate = useMemo(() => {
        if (hasMeasuredPower(route.points) || !canEstimatePower(route.points)) return null;
        return estimatePower(route.points, { riderWeight, bikeWeight, subSport: route.summary.subSport });
    }, [route.points, route.summary.subSport, riderWeight, bikeWeight]);

    const series = useMemo(() => {
        const base = getChartSeries(route.points);
        return estimate ? base.map(s => ({ ...s, estPower: estimate.chart[s.index] })) : base;
    }, [route.points, estimate]);
    const availableMetrics = useMemo(
        () => METRICS.filter(m => series.some(s => s[m.value] != null)),
        [series]
    );
    const stats = useMemo(
        () => buildStats(route.summary, estimate, riderWeight),
        [route.summary, estimate, riderWeight]
    );

    const [metric, setMetric] = useState(null);
    const [hoverIndex, setHoverIndex] = useState(null);

    const active = availableMetrics.find(m => m.value === metric) ?? availableMetrics[0];
    const hoverPoint = hoverIndex != null ? route.points[hoverIndex] : null;
    const showCharts = active && series.some(s => s.distance != null);

    const handleMouseMove = (state) => {
        const i = state?.activeTooltipIndex;
        const sample = i != null ? series[Number(i)] : null;
        setHoverIndex(sample ? sample.index : null);
    };

    return (
        <VStack h="100%" w="100%" gap={3} align="stretch">
            <HStack
                gap={2}
                flexWrap={{ base: 'nowrap', md: 'wrap' }}
                overflowX={{ base: 'auto', md: 'visible' }}
                flexShrink={0}
                px={{ base: 3, md: 0 }}
                pt={{ base: 2, md: 0 }}
                pb={{ base: 1, md: 0 }}
            >
                {stats.map(s => (
                    <Stat.Root key={s.label} borderWidth="1px" rounded="md" px={3} py={1.5} flex="0 0 auto" size="sm">
                        <Stat.Label fontSize="xs">{s.label}</Stat.Label>
                        <Stat.ValueText fontSize="md" alignItems="baseline">
                            {s.value} {s.unit && <Stat.ValueUnit>{s.unit}</Stat.ValueUnit>}
                        </Stat.ValueText>
                    </Stat.Root>
                ))}
            </HStack>

            <Box flex="1" minH="250px" rounded={{ base: 'none', md: 'lg' }} overflow="hidden" borderWidth={{ base: 0, md: '1px' }}>
                <Map
                    points={latLngs}
                    highlight={hoverPoint ? [hoverPoint.lat, hoverPoint.lng] : null}
                />
            </Box>

            {showCharts && (
                <VStack gap={2} align="stretch" px={{ base: 3, md: 0 }} pb={{ base: 3, md: 0 }}>
                    {availableMetrics.length > 1 && (
                        <Box overflowX="auto">
                            <SegmentedControl
                                size="sm"
                                value={active.value}
                                onValueChange={(e) => setMetric(e.value)}
                                items={availableMetrics.map(m => ({ value: m.value, label: m.label }))}
                            />
                        </Box>
                    )}
                    <Box h={{ base: '150px', md: '200px' }}>
                        <ResponsiveContainer initialDimension={{ width: 1, height: 1 }}>
                            <AreaChart
                                data={series}
                                margin={{ top: 5, right: 10, left: 0, bottom: 0 }}
                                onMouseMove={handleMouseMove}
                                onMouseLeave={() => setHoverIndex(null)}
                            >
                                <defs>
                                    <linearGradient id={`fill-${active.value}`} x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor={active.color} stopOpacity={0.5} />
                                        <stop offset="100%" stopColor={active.color} stopOpacity={0.05} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" stroke="var(--chakra-colors-border)" vertical={false} />
                                <XAxis
                                    dataKey="distance"
                                    type="number"
                                    domain={['dataMin', 'dataMax']}
                                    tickFormatter={(v) => `${round(v, 1)}`}
                                    unit=" km"
                                    fontSize={12}
                                    tick={{ fill: 'var(--chakra-colors-fg-muted)' }}
                                    stroke="var(--chakra-colors-border)"
                                />
                                <YAxis
                                    domain={active.value === 'altitude' ? ['dataMin - 10', 'dataMax + 10'] : ['auto', 'auto']}
                                    tickFormatter={(v) => `${round(v)}`}
                                    width={45}
                                    fontSize={12}
                                    tick={{ fill: 'var(--chakra-colors-fg-muted)' }}
                                    stroke="var(--chakra-colors-border)"
                                />
                                <Tooltip
                                    contentStyle={{ background: 'var(--chakra-colors-bg-panel)', border: '1px solid var(--chakra-colors-border)', borderRadius: 8, fontSize: 12 }}
                                    labelStyle={{ color: 'var(--chakra-colors-fg-muted)' }}
                                    itemStyle={{ color: 'var(--chakra-colors-fg)' }}
                                    labelFormatter={(v) => `${round(v, 2)} km`}
                                    formatter={(value) => [`${value} ${active.unit}`, active.label]}
                                />
                                <Area
                                    type="monotone"
                                    dataKey={active.value}
                                    stroke={active.color}
                                    fill={`url(#fill-${active.value})`}
                                    strokeWidth={2}
                                    dot={false}
                                    connectNulls
                                    isAnimationActive={false}
                                />
                            </AreaChart>
                        </ResponsiveContainer>
                    </Box>
                    {active.value === 'estPower' ? (
                        <HStack gap={3} flexWrap="wrap" fontSize="xs" color="fg.muted">
                            <HStack gap={1}>
                                <Text>Rider</Text>
                                <Input
                                    type="number"
                                    size="2xs"
                                    w="60px"
                                    defaultValue={riderWeight}
                                    onBlur={(e) => updatePowerSetting('riderWeight', e.target.value)}
                                />
                                <Text>kg</Text>
                            </HStack>
                            <HStack gap={1}>
                                <Text>Bike</Text>
                                <Input
                                    type="number"
                                    size="2xs"
                                    w="60px"
                                    defaultValue={bikeWeight}
                                    onBlur={(e) => updatePowerSetting('bikeWeight', e.target.value)}
                                />
                                <Text>kg</Text>
                            </HStack>
                            <Text>
                                Estimated from speed, elevation and weight. Accurate on climbs; on flat roads
                                wind and drafting can shift it by 20% or more.
                            </Text>
                        </HStack>
                    ) : (
                        <Text fontSize="xs" color="fg.muted" display={{ base: 'none', md: 'block' }}>
                            Hover the chart to see where you were on the map.
                        </Text>
                    )}
                </VStack>
            )}
        </VStack>
    );
};

export default RouteDetail;
