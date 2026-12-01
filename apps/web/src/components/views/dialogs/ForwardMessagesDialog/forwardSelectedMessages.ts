/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import Modal from "../../../../Modal";
import dis from "../../../../dispatcher/dispatcher";
import { _t } from "../../../../languageHandler";
import { Action } from "../../../../dispatcher/actions";
import { type ViewRoomPayload } from "../../../../dispatcher/payloads/ViewRoomPayload";
import { TimelineRenderingType } from "../../../../contexts/RoomContext";
import { type MessageSelectionStore } from "../../../../stores/MessageSelectionStore";
import { forwardMessages } from "../../../../events/forward/forwardMessages";
import { isSelectableForForward } from "../../../../events/forward/isSelectableForForward";
import SettingsStore from "../../../../settings/SettingsStore";
import { SDKContextClass } from "../../../../contexts/SDKContextClass";
import { ForwardMessagesDialog } from "./ForwardMessagesDialog";

/**
 * Open the "Forward to" picker for some messages, then forward them to the chosen chats.
 * To one chat, that chat then opens, with focus in its composer.
 *
 * @param events - The messages, in the order they should arrive.
 * @param sourceRoomId - The room they come from. It is not offered.
 * @returns The chats forwarded to, or nothing if the picker was cancelled.
 */
async function pickChatsAndForward(
    cli: MatrixClient,
    events: MatrixEvent[],
    sourceRoomId: string,
): Promise<string[] | undefined> {
    const { finished } = Modal.createDialog(ForwardMessagesDialog, {
        matrixClient: cli,
        sourceRoomId,
    });
    const [roomIds] = await finished;
    if (!roomIds?.length) return undefined;

    forwardMessages(cli, events, roomIds);
    if (roomIds.length === 1) {
        dis.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            room_id: roomIds[0],
            metricsTrigger: undefined,
        });
    }
    return roomIds;
}

/**
 * Open the "Forward to" picker for the selected messages, then forward them.
 *
 * Cancelling the picker keeps the selection. After Send the selection ends, and:
 * - to one chat: that chat opens, with focus in its composer;
 * - to several: the user stays, focus goes back to the composer, and a toast confirms the forward.
 */
export async function forwardSelectedMessages(cli: MatrixClient, store: MessageSelectionStore): Promise<void> {
    const { roomId, threadId } = store.getSnapshot();
    if (!roomId) return;
    const events = store.selectedInTimelineOrder();
    if (events.length === 0) return;

    const roomIds = await pickChatsAndForward(cli, events, roomId);
    if (!roomIds) return;
    store.end();
    if (roomIds.length === 1) return;

    store.showNotice(_t("timeline|selection|forwarded", { count: events.length }), roomId, threadId);
    dis.dispatch({
        action: Action.FocusSendMessageComposer,
        context: threadId ? TimelineRenderingType.Thread : TimelineRenderingType.Room,
    });
}

/**
 * Forward on a search result: the same "Forward to" picker, for that one message. Search results have no
 * selection mode. To one chat, that chat opens; to several, the user stays on the results and a toast confirms the
 * forward.
 *
 * Stickers, polls and live locations, and everything when `feature_multi_select_forward` is off or the labs timeline
 * is on, keep today's single-message forward dialog.
 *
 * @param roomId - The room whose search results these are. The toast shows there.
 * @returns Whether the picker was opened; if not, the caller opens today's dialog.
 */
export function forwardSearchResult(
    cli: MatrixClient,
    event: MatrixEvent,
    timelineRenderingType: TimelineRenderingType,
    roomId: string | undefined,
): boolean {
    if (!SettingsStore.getValue("feature_multi_select_forward")) return false;
    if (SettingsStore.getValue("feature_new_timeline")) return false;
    if (timelineRenderingType !== TimelineRenderingType.Search || !roomId) return false;
    const sourceRoomId = event.getRoomId();
    if (!sourceRoomId || !isSelectableForForward(event)) return false;

    void pickChatsAndForward(cli, [event], sourceRoomId).then((roomIds) => {
        if (roomIds && roomIds.length > 1) {
            SDKContextClass.instance.messageSelectionStore.showNotice(
                _t("timeline|selection|forwarded", { count: 1 }),
                roomId,
                null,
            );
        }
    });
    return true;
}
