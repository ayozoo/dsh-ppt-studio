import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import type { DraftTurnEvent } from "#contracts";
import { SSE_BATCH_SIZE, type Store, type EventPayload } from "./store.js";

type Subscription = { deckId: string; close: () => void };

export class SseHub {
	private readonly listeners = new EventEmitter().setMaxListeners(0);
	private readonly clients = new Set<Subscription>();

	constructor(private readonly store: Store) {}

	publish(deckId: string, turnId: string | null, payload: EventPayload) {
		this.store.putEvent(deckId, turnId, payload);
		if (this.listeners.listenerCount(deckId)) {
			this.store.afterCommit(() =>
				queueMicrotask(() => this.listeners.emit(deckId)),
			);
		}
	}

	open(
		response: ServerResponse,
		deckId: string,
		turnId: string,
		after: number,
	) {
		this.subscribe(
			response,
			deckId,
			() => ({ after }),
			(cursor) => this.store.events(deckId, turnId, cursor),
			"heartbeat",
		);
	}

	openDeck(response: ServerResponse, deckId: string, after?: number) {
		this.subscribe(
			response,
			deckId,
			() => this.store.externalResume(deckId, after),
			(cursor) => this.store.externalEvents(deckId, cursor),
			"keepalive",
		);
	}

	private subscribe(
		response: ServerResponse,
		deckId: string,
		initialize: () => { after: number; catchup?: DraftTurnEvent },
		read: (cursor: number) => DraftTurnEvent[],
		heartbeat: string,
	) {
		if (response.destroyed) return;
		let cursor: number | undefined;
		let catchup: DraftTurnEvent | undefined;
		let blocked = false;
		let closed = false;
		const cleanup = () => {
			if (closed) return;
			closed = true;
			clearInterval(ping);
			this.listeners.off(deckId, pump);
			response.off("drain", resume);
			response.off("close", cleanup);
			this.clients.delete(subscription);
			if (response.headersSent && !response.destroyed) response.end();
		};
		const send = (item: DraftTurnEvent) => {
			cursor = Number(item.id);
			blocked = !response.write(
				`id: ${item.id}\nevent: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`,
			);
		};
		const pump = () => {
			if (closed || blocked || cursor === undefined) return;
			if (catchup) {
				send(catchup);
				catchup = undefined;
			}
			while (!blocked && cursor !== undefined) {
				const events = read(cursor);
				for (const item of events) {
					send(item);
					if (blocked) return;
				}
				if (events.length < SSE_BATCH_SIZE) return;
			}
		};
		const resume = () => {
			blocked = false;
			pump();
		};
		const ping = setInterval(() => {
			if (!blocked) blocked = !response.write(`: ${heartbeat}\n\n`);
		}, 15000);
		ping.unref();
		const subscription = { deckId, close: cleanup };
		this.clients.add(subscription);
		this.listeners.on(deckId, pump);
		response.on("close", cleanup);
		response.on("drain", resume);
		try {
			// Subscribe before capturing tail, then drain the durable ledger before yielding.
			const initial = initialize();
			cursor = initial.after;
			catchup = initial.catchup;
			response.writeHead(200, {
				"content-type": "text/event-stream",
				"cache-control": "no-cache, no-transform",
				"x-accel-buffering": "no",
			});
			response.flushHeaders();
			pump();
		} catch (error) {
			cleanup();
			throw error;
		}
	}
	closeDeck(deckId: string) {
		for (const client of this.clients) {
			if (client.deckId === deckId) client.close();
		}
	}

	close() {
		for (const client of this.clients) client.close();
	}
}
