import {
    Dialog,
    CloseButton,
    Button,
    Portal,
    HStack,
    Box,
    Text,
    VStack,
    IconButton,
    Grid,
    Stat,
    SimpleGrid,
} from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { LuChevronLeft, LuChevronRight } from "react-icons/lu";
import { BsCalendar3 } from "react-icons/bs";
import {
    format,
    startOfMonth,
    endOfMonth,
    startOfWeek,
    endOfWeek,
    eachDayOfInterval,
    isSameDay,
    isSameMonth,
    addMonths,
    subMonths,
} from "date-fns";
import { fmtNumber, fmtClock, splitDuration } from "../utils/format";

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const dayKey = (d) => format(d, 'yyyy-MM-dd');

const CalendarDialog = ({ routes, open, onOpenChange, onOpenRoute }) => {
    const today = new Date();
    const [currentMonth, setCurrentMonth] = useState(startOfMonth(today));
    const [activeDay, setActiveDay] = useState(null);

    // Routes by day, built once instead of filtering every route for every cell
    const byDay = useMemo(() => {
        const map = new Map();
        for (const r of routes) {
            if (!r.summary?.startTime) continue;
            const key = dayKey(new Date(r.summary.startTime));
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(r);
        }
        return map;
    }, [routes]);

    const calendarDays = eachDayOfInterval({
        start: startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 1 }),
        end: endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 1 }),
    });

    const getRoutesForDay = (day) => byDay.get(dayKey(day)) ?? [];

    const isNextDisabled = isSameMonth(currentMonth, today);

    const monthRoutes = calendarDays.filter(d => isSameMonth(d, currentMonth)).flatMap(getRoutesForDay);
    const monthStats = monthRoutes.reduce(
        (acc, r) => ({
            activities: acc.activities + 1,
            distance: acc.distance + (r.summary.totalDistance ?? 0),
            movingTime: acc.movingTime + (r.summary.totalMovingTime ?? 0),
            calories: acc.calories + (r.summary.totalCalories ?? 0),
        }),
        { activities: 0, distance: 0, movingTime: 0, calories: 0 }
    );

    return (
        <Dialog.Root size="full" open={open} onOpenChange={onOpenChange} lazyMount unmountOnExit>
            <Portal>
                <Dialog.Positioner>
                    <Dialog.Content>
                        <Dialog.Header borderBottomWidth="1px" py={3} display="flex" alignItems="center" justifyContent="space-between" gap={3}>
                            <Dialog.Title>Calendar</Dialog.Title>
                            <Dialog.CloseTrigger asChild position="static">
                                <CloseButton size="sm" />
                            </Dialog.CloseTrigger>
                        </Dialog.Header>
                        <Dialog.Body py={5} maxW="6xl" mx="auto" w="full">
                            {/* Month navigation */}
                            <HStack justify="center" mb={4} gap={4}>
                                <IconButton
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setCurrentMonth(m => subMonths(m, 1))}
                                    aria-label="Previous month"
                                >
                                    <LuChevronLeft />
                                </IconButton>
                                <Text fontWeight="semibold" fontSize="lg" minW="160px" textAlign="center">
                                    {format(currentMonth, 'MMMM yyyy')}
                                </Text>
                                <IconButton
                                    variant="ghost"
                                    size="sm"
                                    disabled={isNextDisabled}
                                    onClick={() => setCurrentMonth(m => addMonths(m, 1))}
                                    aria-label="Next month"
                                >
                                    <LuChevronRight />
                                </IconButton>
                                {!isNextDisabled && (
                                    <Button size="xs" variant="outline" onClick={() => setCurrentMonth(startOfMonth(today))}>
                                        Today
                                    </Button>
                                )}
                            </HStack>

                            {/* Monthly stats */}
                            {monthStats.activities > 0 && (
                                <SimpleGrid columns={{ base: 2, md: monthStats.calories > 0 ? 4 : 3 }} gap={3} mb={4}>
                                    <Stat.Root borderWidth="1px" rounded="lg" p={3}>
                                        <Stat.Label>Rides</Stat.Label>
                                        <Stat.ValueText>{monthStats.activities}</Stat.ValueText>
                                    </Stat.Root>
                                    <Stat.Root borderWidth="1px" rounded="lg" p={3}>
                                        <Stat.Label>Distance</Stat.Label>
                                        <Stat.ValueText alignItems="baseline">
                                            {fmtNumber(monthStats.distance, 1)} <Stat.ValueUnit>km</Stat.ValueUnit>
                                        </Stat.ValueText>
                                    </Stat.Root>
                                    <Stat.Root borderWidth="1px" rounded="lg" p={3}>
                                        <Stat.Label>Moving time</Stat.Label>
                                        <Stat.ValueText alignItems="baseline">
                                            {splitDuration(monthStats.movingTime).hours}<Stat.ValueUnit>h</Stat.ValueUnit>{" "}
                                            {splitDuration(monthStats.movingTime).minutes}<Stat.ValueUnit>min</Stat.ValueUnit>
                                        </Stat.ValueText>
                                    </Stat.Root>
                                    {monthStats.calories > 0 && (
                                        <Stat.Root borderWidth="1px" rounded="lg" p={3}>
                                            <Stat.Label>Calories</Stat.Label>
                                            <Stat.ValueText alignItems="baseline">
                                                {fmtNumber(monthStats.calories)} <Stat.ValueUnit>kcal</Stat.ValueUnit>
                                            </Stat.ValueText>
                                        </Stat.Root>
                                    )}
                                </SimpleGrid>
                            )}

                            {/* Weekday headers */}
                            <Grid templateColumns="repeat(7, 1fr)" mb={1}>
                                {WEEKDAYS.map(day => (
                                    <Box key={day} textAlign="center" py={2}>
                                        <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                                            {day}
                                        </Text>
                                    </Box>
                                ))}
                            </Grid>

                            {/* Calendar grid */}
                            <Grid templateColumns="repeat(7, 1fr)" gap={1}>
                                {calendarDays.map((day, idx) => {
                                    const dayRoutes = getRoutesForDay(day);
                                    const isCurrentMonth = isSameMonth(day, currentMonth);
                                    const isToday = isSameDay(day, today);
                                    const hasRoutes = dayRoutes.length > 0;

                                    // Tooltip positioning: flip left for right-side columns, flip up for last rows
                                    const col = idx % 7;
                                    const totalRows = Math.ceil(calendarDays.length / 7);
                                    const row = Math.floor(idx / 7);
                                    const tooltipHAlign = col >= 4 ? { right: 0 } : { left: 0 };
                                    const tooltipVAlign = row >= totalRows - 2
                                        ? { bottom: "100%", mb: 1, mt: 0 }
                                        : { top: "100%", mt: 1, mb: 0 };

                                    return (
                                        <Box
                                            key={idx}
                                            position="relative"
                                            minH={{ base: '48px', md: '90px' }}
                                            p={1.5}
                                            borderRadius="md"
                                            borderWidth="1px"
                                            borderColor={isToday ? "green.500" : "border"}
                                            bg={isCurrentMonth ? undefined : "bg.subtle"}
                                            opacity={isCurrentMonth ? 1 : 0.35}
                                            cursor={hasRoutes && isCurrentMonth ? "pointer" : "default"}
                                            onMouseEnter={() => hasRoutes && isCurrentMonth && setActiveDay(day)}
                                            onMouseLeave={() => setActiveDay(null)}
                                            onClick={() => hasRoutes && isCurrentMonth && setActiveDay(d => d && isSameDay(d, day) ? null : day)}
                                        >
                                            <Text
                                                fontSize={{ base: 'xs', md: 'sm' }}
                                                fontWeight={isToday ? "bold" : "normal"}
                                                color={isToday ? "green.500" : undefined}
                                                mb={1}
                                            >
                                                {format(day, 'd')}
                                            </Text>

                                            {/* Route labels — text on desktop, dots on mobile */}
                                            {isCurrentMonth && hasRoutes && (
                                                <>
                                                    <VStack gap={1} align="stretch" display={{ base: 'none', md: 'flex' }}>
                                                        {dayRoutes.slice(0, 2).map((route, i) => (
                                                            <Box key={i} bg="green.subtle" borderRadius="sm" px={1} py={0.5}>
                                                                <Text fontSize="xs" color="green.fg" overflow="hidden" textOverflow="ellipsis" whiteSpace="nowrap">
                                                                    {route.routeName}
                                                                </Text>
                                                            </Box>
                                                        ))}
                                                        {dayRoutes.length > 2 && (
                                                            <Text fontSize="xs" color="fg.muted" pl={1}>+{dayRoutes.length - 2} more</Text>
                                                        )}
                                                    </VStack>
                                                    <HStack gap={1} display={{ base: 'flex', md: 'none' }} flexWrap="wrap">
                                                        {dayRoutes.slice(0, 3).map((_, i) => (
                                                            <Box key={i} w="6px" h="6px" borderRadius="full" bg="green.500" />
                                                        ))}
                                                        {dayRoutes.length > 3 && (
                                                            <Box w="6px" h="6px" borderRadius="full" bg="green.300" />
                                                        )}
                                                    </HStack>
                                                </>
                                            )}

                                            {/* Tooltip — hover on desktop, tap on mobile */}
                                            {activeDay && isSameDay(activeDay, day) && (
                                                <Box
                                                    position="absolute"
                                                    zIndex={20}
                                                    {...tooltipHAlign}
                                                    {...tooltipVAlign}
                                                    bg="bg.panel"
                                                    borderWidth="1px"
                                                    borderColor="border"
                                                    borderRadius="md"
                                                    p={3}
                                                    shadow="lg"
                                                    minW="210px"
                                                    maxW="260px"
                                                >
                                                    <Text fontSize="xs" fontWeight="semibold" color="fg.muted" mb={2}>
                                                        {format(day, 'MMMM d, yyyy')}
                                                    </Text>
                                                    <VStack align="stretch" gap={2}>
                                                        {dayRoutes.map((route, i) => (
                                                            <Box
                                                                key={i}
                                                                borderTopWidth={i > 0 ? "1px" : "0"}
                                                                borderColor="border"
                                                                pt={i > 0 ? 2 : 0}
                                                            >
                                                                <Box
                                                                    as="button"
                                                                    type="button"
                                                                    display="block"
                                                                    maxW="100%"
                                                                    textAlign="start"
                                                                    fontSize="sm"
                                                                    fontWeight="semibold"
                                                                    color="teal.fg"
                                                                    _hover={{ textDecoration: "underline" }}
                                                                    mb={1}
                                                                    overflow="hidden"
                                                                    textOverflow="ellipsis"
                                                                    whiteSpace="nowrap"
                                                                    onClick={(e) => { e.stopPropagation(); onOpenRoute?.(route); }}
                                                                >
                                                                    {route.routeName}
                                                                </Box>
                                                                <VStack align="start" gap={0.5}>
                                                                    {route.summary.totalDistance != null && (
                                                                        <Text fontSize="xs" color="fg.muted">
                                                                            Distance: {fmtNumber(route.summary.totalDistance, 1)} km
                                                                        </Text>
                                                                    )}
                                                                    {route.summary.totalMovingTime != null && (
                                                                        <Text fontSize="xs" color="fg.muted">
                                                                            Moving time: {fmtClock(route.summary.totalMovingTime)} h
                                                                        </Text>
                                                                    )}
                                                                    {route.summary.avgSpeed > 0 && (
                                                                        <Text fontSize="xs" color="fg.muted">
                                                                            Avg speed: {fmtNumber(route.summary.avgSpeed, 1)} km/h
                                                                        </Text>
                                                                    )}
                                                                    {route.summary.totalCalories > 0 && (
                                                                        <Text fontSize="xs" color="fg.muted">
                                                                            Calories: {fmtNumber(route.summary.totalCalories)} kcal
                                                                        </Text>
                                                                    )}
                                                                </VStack>
                                                            </Box>
                                                        ))}
                                                    </VStack>
                                                </Box>
                                            )}
                                        </Box>
                                    );
                                })}
                            </Grid>
                        </Dialog.Body>
                    </Dialog.Content>
                </Dialog.Positioner>
            </Portal>
        </Dialog.Root>
    );
};

export default CalendarDialog;
