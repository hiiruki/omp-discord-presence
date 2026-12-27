import { MODEL_ICON_RULES, PROVIDER_ICON_RULES, type IconRule } from "./model-icons.generated.ts";

// Lobe-icons rules (see scripts/sync-model-icons.ts); keys are Discord Art Assets uploaded from assets/models/.
const compile = (rules: readonly IconRule[]) =>
	rules.map(([keywords, key]) => [keywords.map((keyword) => new RegExp(keyword, "i")), key] as const);
const MODEL_ICONS = compile(MODEL_ICON_RULES);
const PROVIDER_ICONS = compile(PROVIDER_ICON_RULES);

/** The logo key for a model: lobe's first model rule hit, else the provider rule (Claude via Copilot stays Claude). */
export const modelIconKey = (model: { provider: string; id: string }): string | undefined => {
	const hit = (rules: typeof MODEL_ICONS, value: string) => rules.find(([patterns]) => patterns.some((p) => p.test(value)));
	return (hit(MODEL_ICONS, model.id.toLowerCase()) ?? hit(PROVIDER_ICONS, model.provider.toLowerCase()))?.[1] ?? undefined;
};
