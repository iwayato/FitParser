import {
    Dialog,
    CloseButton,
    Portal,
    Box,
    Text,
    VStack,
    HStack,
    IconButton,
    Button,
    NativeSelect,
    SimpleGrid,
} from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
    LuChevronLeft,
    LuChevronRight,
    LuSparkles,
    LuShare2,
    LuRotateCcw,
    LuArrowUpRight,
    LuArrowDownRight,
} from "react-icons/lu";
import { BarChart, Bar, XAxis, Cell, ResponsiveContainer } from "recharts";
import { DarkMode } from "./ui/color-mode";
import { toaster } from "./ui/toaster";
import {
    computeWrapped,
    getAvailableYears,
    formatNumber,
    formatRecordValue,
    formatRouteDate,
} from "../utils/wrappedStats";
import { drawTracks, generateWrappedImage, shareWrappedImage } from "../utils/wrappedImageGenerator";
import "./WrappedDialog.css";

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const plural = (n, word) => `${word}${n === 1 ? '' : 's'}`;

// ---------- Animation helpers ----------

const Reveal = ({ delay = 0, anim = 'rise', children, ...props }) => (
    <Box
        className="wrapped-anim"
        style={{ animation: `wrapped-${anim} 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) ${delay}s both` }}
        {...props}
    >
        {children}
    </Box>
);

const useCountUp = (target, duration) => {
    const [value, setValue] = useState(0);
    useEffect(() => {
        let raf;
        if (prefersReducedMotion()) {
            raf = requestAnimationFrame(() => setValue(target));
            return () => cancelAnimationFrame(raf);
        }
        const start = performance.now();
        const tick = (now) => {
            const t = Math.min(1, (now - start) / duration);
            setValue(target * (1 - Math.pow(1 - t, 3)));
            if (t < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [target, duration]);
    return value;
};

const CountUp = ({ value, decimals = 0, duration = 1400 }) => {
    const current = useCountUp(value, duration);
    return formatNumber(current, decimals);
};

// ---------- Layout primitives ----------

const SlideBody = ({ children, ...props }) => (
    <VStack flex="1" justify="center" align="flex-start" gap={3} w="full" {...props}>
        {children}
    </VStack>
);

const Kicker = (props) => (
    <Text fontSize={{ base: 'lg', md: 'xl' }} fontWeight="medium" opacity={0.9} {...props} />
);

const BigNumber = (props) => (
    <Text
        fontSize={{ base: '7xl', md: '8xl' }}
        fontWeight="900"
        lineHeight="0.95"
        letterSpacing="tight"
        fontVariantNumeric="tabular-nums"
        {...props}
    />
);

const Strong = (props) => <Text as="span" fontWeight="bold" {...props} />;

// ---------- Slides ----------

const IntroSlide = ({ data }) => (
    <VStack flex="1" align="flex-start" w="full">
        <SlideBody>
            <Reveal>
                <Text fontSize="sm" letterSpacing="widest" textTransform="uppercase" opacity={0.85}>
                    fit parser presents
                </Text>
            </Reveal>
            <Reveal delay={0.15}>
                <Text fontSize={{ base: '6xl', md: '7xl' }} fontWeight="900" lineHeight="0.9">
                    Your {data.year}
                </Text>
            </Reveal>
            <Reveal delay={0.3} anim="pop">
                <Text fontSize={{ base: '6xl', md: '7xl' }} fontWeight="900" lineHeight="0.9" color="yellow.300">
                    Wrapped
                </Text>
            </Reveal>
            <Reveal delay={0.7}>
                <Text fontSize="lg" mt={4} maxW="20em">
                    {formatNumber(data.totals.rides)} {plural(data.totals.rides, 'ride')} and {formatNumber(data.totals.distance)} km.
                    Let's look back at your year on the bike.
                </Text>
            </Reveal>
        </SlideBody>
        <Reveal delay={1.2} anim="fade" alignSelf="center">
            <Text
                className="wrapped-anim"
                fontSize="sm"
                style={{ animation: 'wrapped-pulse 1.8s ease-in-out infinite' }}
            >
                Tap or press → to continue
            </Text>
        </Reveal>
    </VStack>
);

const RidesSlide = ({ data }) => (
    <SlideBody>
        <Reveal><Kicker>This year you went out</Kicker></Reveal>
        <Reveal delay={0.15} anim="pop"><BigNumber><CountUp value={data.totals.rides} /></BigNumber></Reveal>
        <Reveal delay={0.25}><Text fontSize="3xl" fontWeight="bold">{plural(data.totals.rides, 'time')}</Text></Reveal>
        <Reveal delay={1}>
            <Text fontSize="lg" mt={4}>
                On <Strong>{data.activeDays}</Strong> different {plural(data.activeDays, 'day')}, averaging{' '}
                <Strong>{formatNumber(data.avgDistance, 1)} km</Strong> per ride.
            </Text>
        </Reveal>
    </SlideBody>
);

const DistanceSlide = ({ data }) => {
    const { distance } = data.totals;
    const { earthPct } = data.equivalences;
    return (
        <SlideBody>
            <Reveal><Kicker>You covered</Kicker></Reveal>
            <Reveal delay={0.15} anim="pop">
                <BigNumber><CountUp value={distance} decimals={distance < 100 ? 1 : 0} /></BigNumber>
            </Reveal>
            <Reveal delay={0.25}><Text fontSize="3xl" fontWeight="bold">kilometers</Text></Reveal>
            <Reveal delay={1}>
                <Text fontSize="lg" mt={4}>
                    {earthPct < 100
                        ? <>That's <Strong>{formatNumber(earthPct, 1)}%</Strong> of the way around the Earth 🌍</>
                        : <>That's <Strong>{formatNumber(earthPct / 100, 1)} laps</Strong> around the Earth 🌍</>}
                </Text>
            </Reveal>
        </SlideBody>
    );
};

const TimeSlide = ({ data }) => {
    const hours = data.totals.movingTime / 3600;
    const { days } = data.equivalences;
    return (
        <SlideBody>
            <Reveal><Kicker>You spent</Kicker></Reveal>
            <Reveal delay={0.15} anim="pop">
                <BigNumber><CountUp value={hours} decimals={hours < 10 ? 1 : 0} /></BigNumber>
            </Reveal>
            <Reveal delay={0.25}><Text fontSize="3xl" fontWeight="bold">hours in the saddle</Text></Reveal>
            <Reveal delay={1}>
                <Text fontSize="lg" mt={4}>
                    {days >= 1
                        ? <>That's <Strong>{formatNumber(days, 1)} full days</Strong> of nonstop pedaling ⏱️</>
                        : <>That's <Strong>{formatNumber(data.totals.movingTime / 60)} minutes</Strong> of pedaling ⏱️</>}
                </Text>
            </Reveal>
        </SlideBody>
    );
};

const EffortSlide = ({ data }) => {
    const { calories, ascent } = data.totals;
    const { pizzaSlices, everests } = data.equivalences;
    return (
        <SlideBody gap={8}>
            {calories > 0 && (
                <VStack align="flex-start" gap={2}>
                    <Reveal><Kicker>You burned</Kicker></Reveal>
                    <Reveal delay={0.15} anim="pop"><BigNumber><CountUp value={calories} /></BigNumber></Reveal>
                    <Reveal delay={0.25}><Text fontSize="3xl" fontWeight="bold">kcal 🔥</Text></Reveal>
                    <Reveal delay={0.9}>
                        <Text fontSize="lg">That's about <Strong>{formatNumber(pizzaSlices)} {plural(pizzaSlices, 'slice')} of pizza</Strong> 🍕</Text>
                    </Reveal>
                </VStack>
            )}
            {ascent > 0 && (
                <VStack align="flex-start" gap={2}>
                    <Reveal delay={calories > 0 ? 1.3 : 0}><Kicker>{calories > 0 ? 'And climbed' : 'You climbed'}</Kicker></Reveal>
                    <Reveal delay={calories > 0 ? 1.45 : 0.15} anim="pop">
                        <Text fontSize={{ base: '5xl', md: '6xl' }} fontWeight="900" lineHeight="1">
                            {formatNumber(ascent)} m
                        </Text>
                    </Reveal>
                    <Reveal delay={calories > 0 ? 1.8 : 0.9}>
                        <Text fontSize="lg">
                            {everests >= 1
                                ? <>That's <Strong>{formatNumber(everests, 1)}×</Strong> Mount Everest 🏔️</>
                                : <>That's <Strong>{formatNumber(everests * 100)}%</Strong> of Mount Everest 🏔️</>}
                        </Text>
                    </Reveal>
                </VStack>
            )}
        </SlideBody>
    );
};

const MonthsSlide = ({ data }) => {
    const { monthly, topMonth } = data.patterns;
    return (
        <SlideBody>
            <Reveal><Kicker>Your biggest month was</Kicker></Reveal>
            <Reveal delay={0.15} anim="pop">
                <Text fontSize={{ base: '6xl', md: '7xl' }} fontWeight="900" lineHeight="1">{topMonth.name}</Text>
            </Reveal>
            <Reveal delay={0.3}>
                <Text fontSize="lg">
                    <Strong>{formatNumber(topMonth.distance)} km</Strong> across {topMonth.rides} {plural(topMonth.rides, 'ride')}
                </Text>
            </Reveal>
            <Reveal delay={0.5} w="full" h="200px" mt={6}>
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height: 200 }}>
                    <BarChart data={monthly} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
                        <XAxis
                            dataKey="short"
                            tickFormatter={(v) => v[0]}
                            interval={0}
                            axisLine={false}
                            tickLine={false}
                            tick={{ fill: 'rgba(255, 255, 255, 0.8)', fontSize: 12 }}
                        />
                        <Bar dataKey="distance" radius={[4, 4, 0, 0]} animationBegin={500} animationDuration={900}>
                            {monthly.map((m) => (
                                <Cell key={m.name} fill={m.name === topMonth.name ? '#ffffff' : 'rgba(255, 255, 255, 0.35)'} />
                            ))}
                        </Bar>
                    </BarChart>
                </ResponsiveContainer>
            </Reveal>
        </SlideBody>
    );
};

const HabitCard = ({ delay, label, value, detail }) => (
    <Reveal delay={delay} w="full">
        <Box bg="blackAlpha.300" rounded="xl" px={4} py={3}>
            <Text fontSize="sm" opacity={0.8}>{label}</Text>
            <Text fontSize="3xl" fontWeight="900" lineHeight="1.2">{value}</Text>
            <Text fontSize="sm" opacity={0.8}>{detail}</Text>
        </Box>
    </Reveal>
);

const HabitsSlide = ({ data }) => {
    const { favoriteWeekday, timeOfDay, weeklyStreak } = data.patterns;
    return (
        <SlideBody gap={3}>
            <Reveal><Kicker mb={2}>Your riding habits</Kicker></Reveal>
            <HabitCard
                delay={0.2}
                label="Favorite day"
                value={`${favoriteWeekday.name}s`}
                detail={`${favoriteWeekday.rides} ${plural(favoriteWeekday.rides, 'ride')} started on a ${favoriteWeekday.name}`}
            />
            <HabitCard
                delay={0.45}
                label="Time of day"
                value={`${timeOfDay.label} ${timeOfDay.emoji}`}
                detail={`${formatNumber(timeOfDay.share)}% of your rides started ${timeOfDay.phrase}`}
            />
            <HabitCard
                delay={0.7}
                label="Longest streak"
                value={`${weeklyStreak} ${plural(weeklyStreak, 'week')} in a row`}
                detail="Riding at least once every week"
            />
        </SlideBody>
    );
};

const RecordsSlide = ({ data }) => (
    <SlideBody gap={3}>
        <Reveal><Kicker mb={2}>Your personal bests 🏆</Kicker></Reveal>
        <VStack align="stretch" gap={2.5} w="full">
            {data.records.map((record, i) => (
                <Reveal key={record.key} delay={0.2 + i * 0.15}>
                    <Box bg="whiteAlpha.100" rounded="xl" px={4} py={3}>
                        <HStack justify="space-between" align="baseline" gap={3}>
                            <Text fontSize="sm" opacity={0.85}>{record.label}</Text>
                            <Text fontSize="2xl" fontWeight="800" color="yellow.300" whiteSpace="nowrap">
                                {formatRecordValue(record)}
                            </Text>
                        </HStack>
                        <Text fontSize="xs" opacity={0.65} truncate>
                            {record.best.route.routeName} · {formatRouteDate(record.best.route)}
                        </Text>
                    </Box>
                </Reveal>
            ))}
        </VStack>
    </SlideBody>
);

const RoutesCanvas = ({ tracks }) => {
    const containerRef = useRef(null);
    const canvasRef = useRef(null);

    useEffect(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        let raf;

        // Draws the routes one batch per frame, in chronological order
        const render = () => {
            cancelAnimationFrame(raf);
            const { width, height } = container.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            const ctx = canvas.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            const box = { x: 0, y: 0, w: width, h: height, pad: 12, lineWidth: 1.6 };

            if (prefersReducedMotion()) {
                drawTracks(ctx, tracks, box);
                return;
            }
            const duration = 1800;
            const start = performance.now();
            let drawn = 0;
            const tick = (now) => {
                const t = Math.min(1, (now - start) / duration);
                const target = Math.ceil(t * tracks.length);
                if (target > drawn) {
                    drawTracks(ctx, tracks, { ...box, from: drawn, to: target });
                    drawn = target;
                }
                if (t < 1) raf = requestAnimationFrame(tick);
            };
            raf = requestAnimationFrame(tick);
        };

        const observer = new ResizeObserver(render);
        observer.observe(container);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(raf);
        };
    }, [tracks]);

    return (
        <Box ref={containerRef} position="relative" w="full" flex="1" minH="0">
            <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
        </Box>
    );
};

const MapSlide = ({ data }) => {
    const { tracks, hidden } = data.map;
    return (
        <VStack flex="1" align="stretch" gap={1} w="full" minH="0">
            <Reveal><Kicker>Everywhere you rode</Kicker></Reveal>
            <Reveal delay={0.1}>
                <Text fontSize="sm" opacity={0.75}>
                    {tracks.length} {plural(tracks.length, 'route')}
                    {hidden > 0 && ` · +${hidden} in other areas`}
                </Text>
            </Reveal>
            <RoutesCanvas tracks={tracks} />
        </VStack>
    );
};

const ComparisonRow = ({ metric }) => {
    const rounded = metric.pct === null ? null : Math.round(metric.pct);
    const isUp = rounded === null || rounded >= 0;
    return (
        <HStack bg="blackAlpha.300" rounded="xl" px={4} py={3} justify="space-between">
            <VStack align="flex-start" gap={0}>
                <Text fontSize="sm" opacity={0.8}>{metric.label}</Text>
                <Text fontSize="lg" fontWeight="bold">
                    {formatNumber(metric.current, metric.decimals)} {metric.unit}
                    <Text as="span" fontSize="sm" fontWeight="normal" opacity={0.7}>
                        {' '}vs {formatNumber(metric.previous, metric.decimals)}
                    </Text>
                </Text>
            </VStack>
            <HStack gap={1} color={isUp ? 'green.300' : 'red.300'} fontWeight="bold" fontSize="lg">
                {isUp ? <LuArrowUpRight /> : <LuArrowDownRight />}
                <Text>{rounded === null ? 'new' : `${rounded > 0 ? '+' : ''}${rounded}%`}</Text>
            </HStack>
        </HStack>
    );
};

const ComparisonSlide = ({ data }) => {
    const { comparison, year } = data;

    if (!comparison) {
        return (
            <SlideBody>
                <Reveal><Kicker>Year over year</Kicker></Reveal>
                <Reveal delay={0.15} anim="pop">
                    <Text fontSize={{ base: '5xl', md: '6xl' }} fontWeight="900" lineHeight="1">
                        Your first year on record
                    </Text>
                </Reveal>
                <Reveal delay={0.6}>
                    <Text fontSize="lg" mt={4}>
                        Keep riding — next year's Wrapped will show how you beat {year} 💪
                    </Text>
                </Reveal>
            </SlideBody>
        );
    }

    const distance = comparison.metrics.find((m) => m.key === 'distance');
    const pct = distance.pct === null ? null : Math.round(distance.pct);
    return (
        <SlideBody>
            <Reveal>
                <Kicker>
                    {comparison.samePeriod
                        ? `Compared to the same period of ${comparison.prevYear}`
                        : `Compared to ${comparison.prevYear}`}
                </Kicker>
            </Reveal>
            {pct !== null && (
                <>
                    <Reveal delay={0.15} anim="pop">
                        <BigNumber>{pct > 0 ? '+' : ''}{pct}%</BigNumber>
                    </Reveal>
                    <Reveal delay={0.25}>
                        <Text fontSize="3xl" fontWeight="bold">{pct >= 0 ? 'more kilometers 📈' : 'fewer kilometers 📉'}</Text>
                    </Reveal>
                </>
            )}
            <VStack align="stretch" w="full" gap={2} mt={4}>
                {comparison.metrics.map((metric, i) => (
                    <Reveal key={metric.key} delay={0.7 + i * 0.15}>
                        <ComparisonRow metric={metric} />
                    </Reveal>
                ))}
            </VStack>
        </SlideBody>
    );
};

const SummarySlide = ({ data, onReplay }) => {
    const [file, setFile] = useState(null);
    const [sharing, setSharing] = useState(false);

    // Pre-render the image so the share sheet opens right on click (mobile browsers require it)
    useEffect(() => {
        let cancelled = false;
        generateWrappedImage(data).then((blob) => {
            if (!cancelled) setFile(new File([blob], `wrapped-${data.year}.png`, { type: 'image/png' }));
        });
        return () => { cancelled = true; };
    }, [data]);

    const handleShare = async () => {
        setSharing(true);
        try {
            const result = await shareWrappedImage(file);
            if (result === 'downloaded') {
                toaster.create({ title: 'Image downloaded', type: 'success', duration: 2500 });
            }
        } catch {
            toaster.create({ title: 'Could not share image', type: 'error', duration: 3000 });
        } finally {
            setSharing(false);
        }
    };

    const { totals, patterns } = data;
    const stats = [
        { label: plural(totals.rides, 'ride'), value: formatNumber(totals.rides) },
        { label: 'km', value: formatNumber(totals.distance) },
        { label: 'hours moving', value: formatNumber(totals.movingTime / 3600) },
        totals.calories > 0
            ? { label: 'kcal', value: formatNumber(totals.calories) }
            : { label: plural(data.activeDays, 'active day'), value: formatNumber(data.activeDays) },
    ];

    return (
        <VStack flex="1" justify="center" gap={5} w="full">
            <Reveal textAlign="center">
                <Text fontSize="sm" letterSpacing="widest" textTransform="uppercase" opacity={0.8}>That's a wrap</Text>
                <Text fontSize={{ base: '3xl', md: '4xl' }} fontWeight="900" lineHeight="1.1">Your {data.year} on the bike</Text>
            </Reveal>
            <SimpleGrid columns={2} gap={3} w="full">
                {stats.map((stat, i) => (
                    <Reveal key={stat.label} delay={0.15 + i * 0.1}>
                        <Box bg="whiteAlpha.100" rounded="xl" p={4} textAlign="center">
                            <Text fontSize="3xl" fontWeight="800" lineHeight="1.1">{stat.value}</Text>
                            <Text fontSize="sm" opacity={0.7}>{stat.label}</Text>
                        </Box>
                    </Reveal>
                ))}
            </SimpleGrid>
            <Reveal delay={0.6} w="full">
                <VStack gap={1} fontSize="sm">
                    {patterns.topMonth && (
                        <Text>Top month: <Strong>{patterns.topMonth.name}</Strong></Text>
                    )}
                    <Text>Favorite day: <Strong>{patterns.favoriteWeekday.name}</Strong></Text>
                </VStack>
            </Reveal>
            <Reveal delay={0.8} w="full">
                <VStack gap={2} w="full">
                    <Button
                        w="full"
                        rounded="full"
                        bg="white"
                        color="black"
                        _hover={{ bg: 'whiteAlpha.800' }}
                        loading={!file || sharing}
                        onClick={handleShare}
                    >
                        <LuShare2 /> Share image
                    </Button>
                    <Button variant="ghost" color="white" rounded="full" onClick={onReplay}>
                        <LuRotateCcw /> Replay
                    </Button>
                </VStack>
            </Reveal>
        </VStack>
    );
};

// Order of the story. Slides with `when` are skipped if there is no data for them.
const SLIDES = [
    { key: 'intro', Component: IntroSlide, bg: 'linear-gradient(160deg, #7c3aed 0%, #db2777 55%, #f97316 100%)' },
    { key: 'rides', Component: RidesSlide, bg: 'linear-gradient(160deg, #0f766e 0%, #0e7490 50%, #1e3a8a 100%)' },
    { key: 'distance', Component: DistanceSlide, bg: 'linear-gradient(160deg, #f97316 0%, #dc2626 60%, #7f1d1d 100%)' },
    { key: 'time', Component: TimeSlide, bg: 'linear-gradient(160deg, #4338ca 0%, #6d28d9 55%, #1e1b4b 100%)' },
    { key: 'effort', Component: EffortSlide, bg: 'linear-gradient(160deg, #b45309 0%, #c2410c 50%, #431407 100%)', when: (d) => d.totals.calories > 0 || d.totals.ascent > 0 },
    { key: 'months', Component: MonthsSlide, bg: 'linear-gradient(160deg, #15803d 0%, #047857 50%, #022c22 100%)', when: (d) => d.patterns.topMonth },
    { key: 'habits', Component: HabitsSlide, bg: 'linear-gradient(160deg, #be185d 0%, #9d174d 50%, #3b0764 100%)' },
    { key: 'records', Component: RecordsSlide, bg: 'linear-gradient(160deg, #1f2937 0%, #111827 60%, #000000 100%)', when: (d) => d.records.length > 0 },
    { key: 'map', Component: MapSlide, bg: 'radial-gradient(circle at 50% 35%, #1e1b4b 0%, #0b0b14 75%)', when: (d) => d.map.tracks.length > 0 },
    { key: 'comparison', Component: ComparisonSlide, bg: 'linear-gradient(160deg, #0369a1 0%, #1d4ed8 50%, #172554 100%)' },
    { key: 'summary', Component: SummarySlide, bg: 'linear-gradient(160deg, #2b0f4c 0%, #140b26 50%, #0d1117 100%)' },
];

// ---------- Dialog ----------

const WrappedDialog = ({ routes, open, onOpenChange }) => {
    const [selectedYear, setSelectedYear] = useState(null);
    const [slide, setSlide] = useState(0);
    const frameRef = useRef(null);

    const years = useMemo(() => getAvailableYears(routes), [routes]);
    const currentYear = new Date().getFullYear();
    const defaultYear = years.includes(currentYear) ? currentYear : years[0];
    const year = years.includes(selectedYear) ? selectedYear : defaultYear;

    const wrapped = useMemo(() => (open && year ? computeWrapped(routes, year) : null), [open, routes, year]);
    const slides = useMemo(() => (wrapped ? SLIDES.filter((s) => !s.when || s.when(wrapped)) : []), [wrapped]);
    const slideCount = slides.length;
    const index = Math.min(slide, Math.max(slideCount - 1, 0));
    const current = slides[index];

    const goNext = () => setSlide(Math.min(index + 1, slideCount - 1));
    const goPrev = () => setSlide(Math.max(index - 1, 0));

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e) => {
            if (e.target instanceof HTMLSelectElement) return;
            if (e.key === 'ArrowRight') setSlide((s) => Math.min(s + 1, slideCount - 1));
            else if (e.key === 'ArrowLeft') setSlide((s) => Math.max(s - 1, 0));
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, slideCount]);

    const handleOpenChange = (details) => {
        if (!details.open) setSlide(0);
        onOpenChange(details);
    };

    // Tap on the left third goes back, anywhere else goes forward (like stories)
    const handleFrameClick = (e) => {
        if (e.target.closest('button, select, a, input')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (e.clientX - rect.left < rect.width * 0.3) goPrev();
        else goNext();
    };

    const SlideComponent = current?.Component;

    return (
        <Dialog.Root
            size="full"
            open={open}
            onOpenChange={handleOpenChange}
            initialFocusEl={() => frameRef.current}
        >
            <Dialog.Backdrop />
            <Portal>
                <Dialog.Positioner>
                    <DarkMode>
                        <Dialog.Content
                            bg="#09090b"
                            color="white"
                            h="100dvh"
                            display="flex"
                            alignItems="center"
                            justifyContent="center"
                            p={{ base: 0, md: 6 }}
                        >
                            <Dialog.Title srOnly>Wrapped {year}</Dialog.Title>
                            <HStack gap={4} h="full" w="full" justify="center">
                                <IconButton
                                    display={{ base: 'none', md: 'flex' }}
                                    variant="ghost"
                                    color="white"
                                    rounded="full"
                                    size="lg"
                                    aria-label="Previous slide"
                                    disabled={index === 0}
                                    onClick={goPrev}
                                >
                                    <LuChevronLeft />
                                </IconButton>

                                <Box
                                    ref={frameRef}
                                    tabIndex={-1}
                                    outline="none"
                                    position="relative"
                                    display="flex"
                                    flexDirection="column"
                                    w="full"
                                    maxW={{ md: '460px' }}
                                    h="full"
                                    maxH={{ md: '880px' }}
                                    rounded={{ base: 'none', md: '2xl' }}
                                    overflow="hidden"
                                    shadow={{ md: '2xl' }}
                                    style={{ background: current?.bg }}
                                    cursor="pointer"
                                    userSelect="none"
                                    onClick={handleFrameClick}
                                >
                                    {/* Progress */}
                                    <HStack gap={1} px={3} pt={3}>
                                        {slides.map((s, i) => (
                                            <Box key={s.key} flex="1" h="3px" rounded="full" bg="whiteAlpha.400" overflow="hidden">
                                                <Box h="full" bg="white" w={i <= index ? '100%' : '0%'} transition="width 0.35s ease" />
                                            </Box>
                                        ))}
                                    </HStack>

                                    {/* Header */}
                                    <HStack px={4} pt={3} justify="space-between">
                                        <HStack gap={1.5}>
                                            <LuSparkles />
                                            <Text fontSize="sm" fontWeight="semibold">Wrapped</Text>
                                        </HStack>
                                        <HStack gap={1}>
                                            <NativeSelect.Root size="xs" width="auto">
                                                <NativeSelect.Field
                                                    aria-label="Year"
                                                    value={year ?? ''}
                                                    onChange={(e) => {
                                                        setSelectedYear(Number(e.target.value));
                                                        setSlide(0);
                                                    }}
                                                    bg="blackAlpha.300"
                                                    borderColor="whiteAlpha.300"
                                                    color="white"
                                                    rounded="full"
                                                >
                                                    {years.map((y) => (
                                                        <option key={y} value={y}>{y}</option>
                                                    ))}
                                                </NativeSelect.Field>
                                                <NativeSelect.Indicator color="white" />
                                            </NativeSelect.Root>
                                            <Dialog.CloseTrigger asChild position="static">
                                                <CloseButton size="sm" color="white" />
                                            </Dialog.CloseTrigger>
                                        </HStack>
                                    </HStack>

                                    {/* Slide */}
                                    {SlideComponent && (
                                        <Box
                                            key={`${year}-${current.key}`}
                                            flex="1"
                                            minH="0"
                                            display="flex"
                                            flexDirection="column"
                                            px={{ base: 6, md: 7 }}
                                            pt={4}
                                            pb={8}
                                            overflowY="auto"
                                        >
                                            <SlideComponent data={wrapped} onReplay={() => setSlide(0)} />
                                        </Box>
                                    )}
                                </Box>

                                <IconButton
                                    display={{ base: 'none', md: 'flex' }}
                                    variant="ghost"
                                    color="white"
                                    rounded="full"
                                    size="lg"
                                    aria-label="Next slide"
                                    disabled={index >= slideCount - 1}
                                    onClick={goNext}
                                >
                                    <LuChevronRight />
                                </IconButton>
                            </HStack>
                        </Dialog.Content>
                    </DarkMode>
                </Dialog.Positioner>
            </Portal>
        </Dialog.Root>
    );
};

export default WrappedDialog;
