import {
	HostToWorkbenchMessageSchema,
	WorkbenchToHostMessageSchema,
} from "#contracts";

const panelId = "ppt-studio";
const labels = { zh: "PPT 工作台", en: "PPT Workbench" };
const getLocale = (value) => (/^en\b/i.test(value ?? "") ? "en" : "zh");

window.__ModuleLoader__.load({
	id: "dsh-ppt-studio",
	factory(require) {
		const React = require("react");
		const h = React.createElement;
		function apply(ctx) {
			const frames = new Set();
			const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
			let locale = getLocale(navigator.language);
			let colorScheme = "light";
			function post(frame, type, payload, requestId = crypto.randomUUID()) {
				const message = HostToWorkbenchMessageSchema.safeParse({
					protocol: "dsh-ppt-bridge.1",
					requestId,
					timestamp: Date.now(),
					type,
					payload,
				});
				if (message.success)
					frame.contentWindow?.postMessage(message.data, location.origin);
			}
			const update = (frame) =>
				post(frame, "dsh-ppt:host-context", {
					colorScheme,
					locale,
					reducedMotion: motion.matches,
				});
			const updateAll = () => frames.forEach(update);
			ctx.effect(() => {
				motion.addEventListener("change", updateAll);
				return () => motion.removeEventListener("change", updateAll);
			});
			ctx.inject(["theme"], (scope) => {
				const push = (snap) => {
					colorScheme = snap.active.colorScheme === "dark" ? "dark" : "light";
					updateAll();
				};
				push(scope.theme.getTheme());
				scope.on("theme/change", push);
			});
			ctx.inject(["locale"], (scope) => {
				const push = (snap) => {
					locale = getLocale(snap.active);
					updateAll();
				};
				push(scope.locale.getSnapshot());
				scope.on("locale/change", push);
			});
			function StudioPanel() {
				const ref = React.useRef(null);
				const [src] = React.useState(() => `/ppt-studio/?lang=${locale}`);
				React.useEffect(() => {
					const frame = ref.current;
					if (!frame) return undefined;
					frames.add(frame);
					const onMessage = async (event) => {
						if (
							event.origin !== location.origin ||
							event.source !== frame.contentWindow
						)
							return;
						const message = WorkbenchToHostMessageSchema.safeParse(event.data);
						if (!message.success) return;
						const { type, payload, requestId } = message.data;
						if (type === "dsh-ppt:ready") update(frame);
						if (type !== "dsh-ppt:open-chat-session") return;
						try {
							const result =
								payload.mode === "resume-bound"
									? await ctx.uiWorkspace.openSession(payload.boundSessionId)
									: await ctx.uiWorkspace.startSession(undefined, {
											prompt: payload.draftPrompt,
											whenDraftExists: "replace",
										});
							const sessionId =
								typeof result === "string"
									? result
									: (result?.sessionId ?? payload.boundSessionId);
							post(
								frame,
								"dsh-ppt:chat-session-result",
								{ ok: true, sessionId },
								requestId,
							);
						} catch (error) {
							post(
								frame,
								"dsh-ppt:chat-session-result",
								{
									ok: false,
									errorMessage:
										error instanceof Error
											? error.message
											: "Unable to open the conversation.",
								},
								requestId,
							);
						}
					};
					window.addEventListener("message", onMessage);
					return () => {
						frames.delete(frame);
						window.removeEventListener("message", onMessage);
					};
				}, []);
				return h("iframe", {
					ref,
					src,
					title: labels[locale],
					allow: "fullscreen",
					onLoad: (event) => update(event.currentTarget),
					style: { border: 0, display: "block", width: "100%", height: "100%" },
				});
			}
			const Icon = () =>
				h("img", {
					src: "/ppt-studio/icon.svg",
					width: 18,
					height: 18,
					alt: "",
				});
			ctx.slots.inject("sidebar.panellist", () =>
				ctx.slots.register(
					{
						name: "sidebar.panellist",
						id: panelId,
						order: 6,
						label: () => labels[locale],
					},
					Icon,
				),
			);
			ctx.slots.inject("main", () =>
				ctx.slots.register({ name: "main", key: panelId }, StudioPanel),
			);
		}
		const plugin = { isPlugin: true, inject: ["slots", "uiWorkspace"], apply };
		Object.defineProperty(plugin, Symbol.toStringTag, { value: "Module" });
		return plugin;
	},
});
