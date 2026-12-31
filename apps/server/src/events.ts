import type { HubEvent } from "@sparkbom/shared";

type Listener = (event: HubEvent) => void;

const listeners = new Set<Listener>();

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publish(event: HubEvent): void {
  for (const listener of listeners) listener(event);
}
