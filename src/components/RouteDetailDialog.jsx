import { lazy, Suspense } from "react";
import { Box, Button, CloseButton, Dialog, HStack, Portal, Spinner, Text, VStack } from "@chakra-ui/react";
import { MdEdit } from "react-icons/md";
import { IoShareSocialOutline } from "react-icons/io5";
import { fmtLongDate } from "../utils/format";

// Map and charts are the heaviest part of the app: load them on first open
const RouteDetail = lazy(() => import("./RouteDetail"));

/**
 * One fullscreen dialog for whichever route is selected (instead of one per row).
 * `route` stays set while closing, so the content doesn't vanish mid-animation.
 */
// No backdrop: the fullscreen content already covers the page, and while closing a
// backdrop would outlive the fading content and flash dark over the list.
const RouteDetailDialog = ({ route, open, onClose, onShare, onEdit, sharing }) => (
    <Dialog.Root size="full" open={open} onOpenChange={({ open }) => !open && onClose()} lazyMount unmountOnExit>
        <Portal>
            <Dialog.Positioner>
                <Dialog.Content display="flex" flexDirection="column" h="100dvh">
                    {route && <>
                        <Dialog.Header borderBottomWidth="1px" py={3} display="flex" alignItems="center" justifyContent="space-between" gap={3}>
                            <VStack align="start" gap={0} minW={0}>
                                <Dialog.Title truncate maxW="100%">{route.routeName}</Dialog.Title>
                                <Text fontSize="sm" color="fg.muted" textTransform="capitalize">
                                    {fmtLongDate(route.summary.startTime)}
                                </Text>
                            </VStack>
                            <HStack gap={1} flexShrink={0}>
                                <Button size="sm" variant="ghost" loading={sharing} onClick={() => onShare(route)}>
                                    <IoShareSocialOutline /> <Box as="span" display={{ base: "none", sm: "inline" }}>Share</Box>
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => onEdit(route)}>
                                    <MdEdit /> <Box as="span" display={{ base: "none", sm: "inline" }}>Edit</Box>
                                </Button>
                                <Dialog.CloseTrigger asChild position="static">
                                    <CloseButton size="sm" />
                                </Dialog.CloseTrigger>
                            </HStack>
                        </Dialog.Header>
                        <Dialog.Body p={{ base: 0, md: 4 }} flex="1" minH="0" overflow="auto">
                            <Suspense fallback={<HStack justify="center" py={16} color="fg.muted"><Spinner size="sm" /><Text>Loading route…</Text></HStack>}>
                                <RouteDetail route={route} />
                            </Suspense>
                        </Dialog.Body>
                    </>}
                </Dialog.Content>
            </Dialog.Positioner>
        </Portal>
    </Dialog.Root>
);

export default RouteDetailDialog;
