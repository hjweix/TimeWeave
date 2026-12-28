import { TaskDomain, createDemoDomain } from "./lib/taskDomain";
const STORAGE_KEY = "timeweave:tasks:v2";
const LEGACY_STORAGE_KEY = "timeweave:tasks:v1";
export function installTauriMock() {
    let domain: TaskDomain = createDemoDomain();
    const stored = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (stored) {
        try {
            const saved = JSON.parse(stored);
            if (saved.format === "timeweave-tasks-v1" || saved.format === "timeweave-tasks-v2") {
                domain = new TaskDomain();
                Object.assign(domain, saved.store);
            }
        }
        catch {
            localStorage.removeItem(STORAGE_KEY);
        }
    }
    const persist = () => localStorage.setItem(STORAGE_KEY, JSON.stringify({ format: "timeweave-tasks-v2", store: domain }));
    const callbacks = new Map<number, (value: unknown) => void>();
    let callbackId = 0;
    const invoke = async (command: string, args: any = {}) => {
        const global = window as any;
        const counts = (global.__TIMEWEAVE_MOCK_INVOKE_COUNTS__ ??= {});
        counts[command] = (counts[command] ?? 0) + 1;
        const hold = global.__TIMEWEAVE_MOCK_HOLDS__?.[command];
        if (hold) {
            hold.entered++;
            await new Promise<void>(resolve => hold.releases.push(resolve));
        }
        const failure = global.__TIMEWEAVE_MOCK_FAILURES__?.[command];
        // A failure may target one argument, for example a single day, so a
        // test can break tomorrow's read without breaking today's.
        if (failure?.remaining > 0 && (!failure.match || failure.match(args))) {
            failure.remaining--;
            throw new Error(failure.message ?? "模拟读取失败");
        }
        if (command === "plugin:updater|check") return global.__TIMEWEAVE_MOCK_UPDATE__ ?? null;
        if (command === "plugin:updater|download") {
            args.onEvent.onmessage({ event: "Started", data: { contentLength: 100 } });
            args.onEvent.onmessage({ event: "Progress", data: { chunkLength: 50 } });
            await new Promise(resolve => setTimeout(resolve, 500));
            args.onEvent.onmessage({ event: "Finished" });
            return 2;
        }
        if (command === "plugin:updater|install" || command === "plugin:process|restart") return;
        const result = domain.invoke(command, args);
        persist();
        return result;
    };
    (window as any).__TAURI_INTERNALS__ = { invoke, transformCallback: (callback: (value: unknown) => void, once = false) => { const id = ++callbackId; callbacks.set(id, once ? (value) => { callbacks.delete(id); callback(value); } : callback); return id; }, unregisterCallback: (id: number) => callbacks.delete(id), runCallback: (id: number, value: unknown) => callbacks.get(id)?.(value) };
    (window as any).__TIMEWEAVE_MOCK__ = {
        format: "timeweave-tasks-v1",
        failNextCommand: (command: string, count = 1, message = "模拟读取失败") => { const failures = ((window as any).__TIMEWEAVE_MOCK_FAILURES__ ??= {}); failures[command] = { remaining: count, message }; },
        setIcloudUnavailable: (reason: string) => { domain.sync.available = false; domain.sync.reason = reason; },
        setIcloudAvailable: () => { domain.sync.available = true; domain.sync.reason = null; },
        localAgentStatusProbeCount: () => ((window as any).__TIMEWEAVE_MOCK_INVOKE_COUNTS__?.get_local_agent_status ?? 0),
    };
}
