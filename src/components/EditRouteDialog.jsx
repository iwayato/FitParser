import { useEffect, useMemo, useState } from "react";
import {
    Button,
    Dialog,
    Field,
    Input,
    InputGroup,
    Portal,
    SimpleGrid,
    Text,
    CloseButton,
} from "@chakra-ui/react";

// Editable summary fields. `decimals` is used to format the current value.
const NUMBER_FIELDS = [
    { key: 'totalDistance', label: 'Distance', unit: 'km', decimals: 2 },
    { key: 'avgSpeed', label: 'Avg speed', unit: 'km/h', decimals: 1 },
    { key: 'maxSpeed', label: 'Max speed', unit: 'km/h', decimals: 1 },
    { key: 'totalAscent', label: 'Ascent', unit: 'm', decimals: 0 },
    { key: 'totalDescent', label: 'Descent', unit: 'm', decimals: 0 },
    { key: 'totalCalories', label: 'Calories', unit: 'kcal', decimals: 0 },
    { key: 'avgHeartRate', label: 'Avg heart rate', unit: 'bpm', decimals: 0 },
    { key: 'maxHeartRate', label: 'Max heart rate', unit: 'bpm', decimals: 0 },
    { key: 'avgCadence', label: 'Avg cadence', unit: 'rpm', decimals: 0 },
    { key: 'maxCadence', label: 'Max cadence', unit: 'rpm', decimals: 0 },
    { key: 'avgPower', label: 'Avg power', unit: 'W', decimals: 0 },
    { key: 'maxPower', label: 'Max power', unit: 'W', decimals: 0 },
];

const TIME_FIELDS = [
    { key: 'totalMovingTime', label: 'Moving time' },
    { key: 'totalTime', label: 'Elapsed time' },
];

const pad = (n) => String(n).padStart(2, '0');

const formatNumber = (value, decimals) => {
    if (value === undefined || value === null || Number.isNaN(Number(value))) return '';
    return String(Math.round(Number(value) * 10 ** decimals) / 10 ** decimals);
};

const formatDuration = (seconds) => {
    if (seconds === undefined || seconds === null) return '';
    const s = Math.round(Number(seconds));
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};

// Accepts HH:MM:SS, HH:MM or plain minutes
const parseDuration = (text) => {
    const parts = text.trim().split(':');
    if (parts.length > 3 || parts.some(p => !/^\d+$/.test(p))) return NaN;
    const nums = parts.map(Number);
    if (nums.length === 1) return nums[0] * 60;
    if (nums.length === 2) return nums[0] * 3600 + nums[1] * 60;
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
};

const formatDateTimeLocal = (value) => {
    if (!value) return '';
    const d = new Date(value.toString());
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const initialValues = (route) => {
    const summary = route?.summary ?? {};
    const values = {
        routeName: route?.routeName ?? '',
        startTime: formatDateTimeLocal(summary.startTime),
    };
    for (const f of NUMBER_FIELDS) values[f.key] = formatNumber(summary[f.key], f.decimals);
    for (const f of TIME_FIELDS) values[f.key] = formatDuration(summary[f.key]);
    return values;
};

const EditRouteDialog = ({ route, open, onOpenChange, onSave }) => {
    const initial = useMemo(() => initialValues(route), [route]);
    const [values, setValues] = useState(initial);
    const [avgSpeedTouched, setAvgSpeedTouched] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (open) {
            setValues(initial);
            setAvgSpeedTouched(false);
        }
    }, [open, initial]);

    // Validation errors per field
    const errors = useMemo(() => {
        const errs = {};
        if (values.routeName.trim().length === 0) errs.routeName = 'Name is required';
        // Every list, chart and the coach rely on the start date: it can't be cleared
        if (!values.startTime) errs.startTime = 'Start date is required';
        else if (Number.isNaN(new Date(values.startTime).getTime())) errs.startTime = 'Invalid date';
        for (const f of NUMBER_FIELDS) {
            const v = values[f.key].trim();
            if (v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0)) errs[f.key] = 'Must be a positive number';
        }
        for (const f of TIME_FIELDS) {
            const v = values[f.key].trim();
            if (v !== '' && Number.isNaN(parseDuration(v))) errs[f.key] = 'Use HH:MM:SS';
        }
        const moving = parseDuration(values.totalMovingTime);
        const elapsed = parseDuration(values.totalTime);
        if (!errs.totalTime && moving > 0 && elapsed > 0 && elapsed < moving) errs.totalTime = 'Must be at least the moving time';
        const pairs = [['avgSpeed', 'maxSpeed'], ['avgHeartRate', 'maxHeartRate'], ['avgCadence', 'maxCadence'], ['avgPower', 'maxPower']];
        for (const [avg, max] of pairs) {
            const a = Number(values[avg]);
            const m = Number(values[max]);
            if (!errs[max] && values[avg].trim() && values[max].trim() && m < a) errs[max] = 'Must be at least the average';
        }
        return errs;
    }, [values]);

    const hasErrors = Object.keys(errors).length > 0;
    const changedKeys = Object.keys(values).filter(k => values[k] !== initial[k]);

    const setField = (key, value) => {
        setValues(prev => {
            const next = { ...prev, [key]: value };
            // Keep the average speed consistent with distance / moving time
            // unless the user typed a value for it explicitly
            if (!avgSpeedTouched && (key === 'totalDistance' || key === 'totalMovingTime')) {
                const km = Number(next.totalDistance);
                const secs = parseDuration(next.totalMovingTime);
                if (km > 0 && secs > 0) next.avgSpeed = formatNumber(km / (secs / 3600), 1);
            }
            return next;
        });
        if (key === 'avgSpeed') setAvgSpeedTouched(true);
    };

    const handleSave = async () => {
        // Only write the fields that actually changed, so untouched values keep
        // their full precision instead of the rounded value shown in the form
        const summaryChanges = {};
        let routeName;
        for (const key of changedKeys) {
            const raw = values[key].trim();
            if (key === 'routeName') routeName = raw;
            else if (key === 'startTime') summaryChanges.startTime = new Date(raw);
            else if (TIME_FIELDS.some(f => f.key === key)) summaryChanges[key] = raw === '' ? null : parseDuration(raw);
            else summaryChanges[key] = raw === '' ? null : Number(raw);
        }
        setSaving(true);
        try {
            await onSave({ routeName, summary: summaryChanges });
        } finally {
            setSaving(false);
        }
    };

    const renderNumberField = ({ key, label, unit }) => (
        <Field.Root key={key} invalid={!!errors[key]}>
            <Field.Label>{label}</Field.Label>
            <InputGroup endElement={<Text fontSize="xs" color="fg.muted">{unit}</Text>}>
                <Input
                    size="sm"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={values[key]}
                    onChange={(e) => setField(key, e.target.value)}
                />
            </InputGroup>
            <Field.ErrorText>{errors[key]}</Field.ErrorText>
        </Field.Root>
    );

    return (
        <Dialog.Root
            placement="center"
            size={{ base: 'md', md: 'xl' }}
            scrollBehavior="inside"
            lazyMount
            unmountOnExit
            open={open}
            onOpenChange={onOpenChange}
        >
            <Dialog.Backdrop />
            <Portal>
                <Dialog.Positioner>
                    <Dialog.Content>
                        <Dialog.Header>
                            <Dialog.Title>Edit route</Dialog.Title>
                        </Dialog.Header>
                        <Dialog.Body>
                            <SimpleGrid columns={{ base: 2, md: 3 }} gap={3}>
                                <Field.Root invalid={!!errors.routeName} gridColumn={{ base: 'span 2', md: 'span 2' }}>
                                    <Field.Label>Name</Field.Label>
                                    <Input
                                        size="sm"
                                        value={values.routeName}
                                        onChange={(e) => setField('routeName', e.target.value)}
                                    />
                                    <Field.ErrorText>{errors.routeName}</Field.ErrorText>
                                </Field.Root>
                                <Field.Root invalid={!!errors.startTime} gridColumn={{ base: 'span 2', md: 'span 1' }}>
                                    <Field.Label>Start</Field.Label>
                                    <Input
                                        size="sm"
                                        type="datetime-local"
                                        value={values.startTime}
                                        onChange={(e) => setField('startTime', e.target.value)}
                                    />
                                    <Field.ErrorText>{errors.startTime}</Field.ErrorText>
                                </Field.Root>
                                {renderNumberField(NUMBER_FIELDS[0])}
                                {TIME_FIELDS.map(({ key, label }) => (
                                    <Field.Root key={key} invalid={!!errors[key]}>
                                        <Field.Label>{label}</Field.Label>
                                        <Input
                                            size="sm"
                                            placeholder="HH:MM:SS"
                                            value={values[key]}
                                            onChange={(e) => setField(key, e.target.value)}
                                        />
                                        <Field.ErrorText>{errors[key]}</Field.ErrorText>
                                    </Field.Root>
                                ))}
                                {NUMBER_FIELDS.slice(1).map(renderNumberField)}
                            </SimpleGrid>
                            <Text fontSize="xs" color="fg.muted" mt={4}>
                                Leave a field empty to clear it. Average speed is recalculated from
                                distance and moving time unless you edit it yourself.
                            </Text>
                        </Dialog.Body>
                        <Dialog.Footer>
                            <Dialog.ActionTrigger asChild>
                                <Button variant="outline">Cancel</Button>
                            </Dialog.ActionTrigger>
                            <Button
                                colorPalette="teal"
                                loading={saving}
                                disabled={hasErrors || changedKeys.length === 0}
                                onClick={handleSave}
                            >
                                Save
                            </Button>
                        </Dialog.Footer>
                        <Dialog.CloseTrigger asChild>
                            <CloseButton size="sm" />
                        </Dialog.CloseTrigger>
                    </Dialog.Content>
                </Dialog.Positioner>
            </Portal>
        </Dialog.Root>
    );
};

export default EditRouteDialog;
