import {
  AI_TIERS,
  aiCapabilities,
  aiExternalKeySchema,
  aiExternalUrlSchema,
  type AiCapability,
  type AiMode,
  type AiModelId,
  type AiSettings,
  type AiSettingsInput,
  type AiTestResult,
  type ComponentItem,
  type ComponentsAnswer,
} from "@philotes/shared";
import { Alert, Box, Button, FormControlLabel, List, ListItem, MenuItem, Radio, RadioGroup, TextField, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api/client";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { componentKeys, useComponents } from "../components/api";
import { fileSize } from "../conversations/format";
import { aiKeys, inputOf, useAiSettings, useAiTest, useSaveAiSettings } from "./api";
import { aiErrorMessage } from "./errors";

type Tier = (typeof AI_TIERS)[number];
const READY: ComponentItem["state"][] = ["installed", "restart_needed"];

/** Bytes a tier downloads: its models and what they need, each once, skipping what is installed. */
function tierBytes(tier: Tier, byId: Map<string, ComponentItem>): number {
  const seen = new Set<string>();
  const visit = (id: string) => {
    const item = byId.get(id);
    if (!item || seen.has(id)) return;
    seen.add(id);
    item.needs.forEach(visit);
  };
  tier.models.forEach(visit);
  return [...seen].reduce((sum, id) => sum + (READY.includes(byId.get(id)!.state) ? 0 : (byId.get(id)!.size ?? 0)), 0);
}

function Tiers({ settings, items }: { settings: AiSettings; items: ComponentItem[] }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const byId = new Map<string, ComponentItem>(items.map((i) => [i.id, i]));
  // The choice is saved first, then each model is asked for in order; the server queues the installs.
  const choose = useMutation({
    mutationFn: async (tier: Tier) => {
      const serve: Partial<Record<AiCapability, AiModelId>> = tier.serve;
      const models = { ...settings.local.models, ...serve };
      const saved = await api.put<AiSettings>("/ai/settings", { ...inputOf(settings), local: { ...settings.local, models } } satisfies AiSettingsInput);
      queryClient.setQueryData(aiKeys.settings, saved);
      let answer: ComponentsAnswer | undefined;
      for (const id of tier.models) {
        const item = byId.get(id);
        if (!item || item.state !== "not_installed" && item.state !== "failed") continue;
        answer = await api.post<ComponentsAnswer>(`/components/${id}/install`);
      }
      if (answer) queryClient.setQueryData(componentKeys.all, answer);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["ai"] }),
  });
  return (
    <>
      <Typography variant="subtitle2" color="text.secondary" id="ai-tiers">
        {t("ai.tiers.title")}
      </Typography>
      {choose.isError && (
        <Alert severity="error" onClose={() => choose.reset()} sx={{ my: 1 }}>
          {aiErrorMessage(t, choose.error)}
        </Alert>
      )}
      <List aria-labelledby="ai-tiers">
        {AI_TIERS.map((tier) => {
          const first = byId.get(tier.models[0]);
          const unavailable = !first || first.state === "unavailable";
          const ready = tier.models.every((id) => !byId.has(id) || byId.get(id)!.state === "unavailable" || READY.includes(byId.get(id)!.state));
          const bytes = tierBytes(tier, byId);
          return (
            <ListItem key={tier.id} disableGutters sx={{ flexWrap: "wrap", gap: 1, alignItems: "flex-start" }}>
              <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
                <Typography variant="body1">{t(`ai.tiers.${tier.id}.title`)}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                  {t(`ai.tiers.${tier.id}.description`)}
                </Typography>
                <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
                  {unavailable
                    ? t("components.state.unavailable", { reason: t(`components.unavailable.${first?.unavailableReason ?? "no_build"}`) })
                    : ready
                      ? t("ai.tiers.ready")
                      : t("ai.tiers.download", { size: fileSize(bytes, i18n.language) })}
                </Typography>
              </Box>
              {!unavailable && (
                <Button variant="outlined" loading={choose.isPending && choose.variables?.id === tier.id} disabled={choose.isPending} aria-label={t("ai.tiers.chooseNamed", { name: t(`ai.tiers.${tier.id}.title`) })} onClick={() => choose.mutate(tier)}>
                  {t("ai.tiers.choose")}
                </Button>
              )}
            </ListItem>
          );
        })}
      </List>
    </>
  );
}

function Capabilities({ settings, items, save, saving }: { settings: AiSettings; items: ComponentItem[]; save: (input: AiSettingsInput) => void; saving: boolean }) {
  const { t } = useTranslation();
  const test = useAiTest();
  const [results, setResults] = useState<Partial<Record<AiCapability, { result?: AiTestResult; error?: string }>>>({});
  const local = settings.mode === "local";
  const run = (cap: AiCapability) => {
    setResults((r) => ({ ...r, [cap]: undefined }));
    test.mutate(cap, {
      onSuccess: (result) => setResults((r) => ({ ...r, [cap]: { result } })),
      onError: (error) => setResults((r) => ({ ...r, [cap]: { error: aiErrorMessage(t, error) } })),
    });
  };
  return (
    <>
      <Typography variant="subtitle2" color="text.secondary" id="ai-capabilities" sx={{ mt: 2 }}>
        {t("ai.capabilities.title")}
      </Typography>
      <List aria-labelledby="ai-capabilities">
        {aiCapabilities.map((cap) => {
          const state = settings.capabilities[cap];
          const stored = settings.local.models[cap];
          const options = items.filter((i) => READY.includes(i.state) && i.ai?.capabilities.includes(cap));
          const showStored = stored && !options.some((o) => o.id === stored);
          const outcome = results[cap];
          const testing = test.isPending && test.variables === cap;
          return (
            <ListItem key={cap} disableGutters sx={{ flexWrap: "wrap", gap: 1, alignItems: "flex-start" }}>
              <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
                <Typography variant="body1">{t(`ai.capabilities.${cap}.title`)}</Typography>
                <Typography variant="caption" color="text.secondary" component="p" role="status" sx={{ overflowWrap: "anywhere" }}>
                  {state.available ? t("ai.capabilities.using", { model: state.model && t(`components.items.${state.model}.title`, { defaultValue: state.model }) }) : t(`ai.reason.${state.reason ?? "no_model"}`)}
                </Typography>
                {local && (
                  <TextField
                    select
                    fullWidth
                    size="small"
                    sx={{ mt: 1 }}
                    label={t("ai.capabilities.model")}
                    value={stored ?? ""}
                    // One save at a time: each sends the whole settings, and a second one built from the old copy would undo the first.
                    disabled={saving}
                    onChange={(e) => save({ ...inputOf(settings), local: { ...settings.local, models: { ...settings.local.models, [cap]: e.target.value === "" ? null : (e.target.value as AiModelId) } } })}
                  >
                    <MenuItem value="">{t("ai.capabilities.default")}</MenuItem>
                    {options.map((o) => (
                      <MenuItem key={o.id} value={o.id}>
                        {t(`components.items.${o.id}.title`)}
                      </MenuItem>
                    ))}
                    {showStored && <MenuItem value={stored}>{t("ai.capabilities.notInstalled", { name: t(`components.items.${stored}.title`) })}</MenuItem>}
                  </TextField>
                )}
                {outcome?.error && (
                  <Alert severity="error" sx={{ mt: 1 }}>
                    {outcome.error}
                  </Alert>
                )}
                {outcome?.result && (
                  <Alert severity="success" sx={{ mt: 1, overflowWrap: "anywhere" }}>
                    {outcome.result.embedding
                      ? t("ai.test.embedding", { dims: outcome.result.embedding.dims, similarity: outcome.result.embedding.similarity.toFixed(2), ms: outcome.result.ms })
                      : outcome.result.text
                        ? t("ai.test.answer", { text: outcome.result.text, ms: outcome.result.ms })
                        : t("ai.test.empty", { ms: outcome.result.ms })}
                  </Alert>
                )}
              </Box>
              <Button variant="outlined" loading={testing} disabled={!state.available || test.isPending} aria-label={t("ai.test.run", { name: t(`ai.capabilities.${cap}.title`) })} onClick={() => run(cap)}>
                {t("ai.test.button")}
              </Button>
            </ListItem>
          );
        })}
      </List>
    </>
  );
}

function External({ settings, save, saving, error }: { settings: AiSettings; save: (input: AiSettingsInput) => void; saving: boolean; error?: string }) {
  const { t } = useTranslation();
  const ext = settings.external;
  const [url, setUrl] = useState(ext?.url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [models, setModels] = useState(ext?.models ?? { text: null, image: null, audio: null, embed: null });
  const [touched, setTouched] = useState(false);
  const urlOk = aiExternalUrlSchema.safeParse(url).success;
  const keyOk = apiKey === "" || aiExternalKeySchema.safeParse(apiKey).success;
  const submit = () => {
    setTouched(true);
    if (!urlOk || !keyOk) return;
    const trimmed = (v: string | null) => (v?.trim() ? v.trim() : null);
    save({
      ...inputOf(settings),
      external: {
        url: url.trim(),
        // Absent keeps the stored key; the server drops it by itself when the address changed.
        ...(apiKey !== "" ? { apiKey: apiKey.trim() } : removeKey ? { apiKey: null } : {}),
        models: { text: trimmed(models.text), image: trimmed(models.image), audio: trimmed(models.audio), embed: trimmed(models.embed) },
      },
    });
    setApiKey("");
    setRemoveKey(false);
  };
  return (
    <Box component="form" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} sx={{ display: "grid", gap: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {t("ai.external.intro")}
      </Typography>
      {ext?.keyUnreadable && <Alert severity="warning">{t("ai.external.keyUnreadable")}</Alert>}
      <TextField fullWidth label={t("ai.external.url")} value={url} onChange={(e) => setUrl(e.target.value)} error={touched && !urlOk} helperText={touched && !urlOk ? t("ai.external.urlInvalid") : t("ai.external.urlHelp")} autoComplete="off" />
      <TextField
        fullWidth
        type="password"
        label={t("ai.external.key")}
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
        error={touched && !keyOk}
        helperText={touched && !keyOk ? t("ai.external.keyInvalid") : ext?.hasKey && !removeKey ? t("ai.external.keyStored") : t("ai.external.keyOptional")}
        autoComplete="off"
      />
      {ext?.hasKey && (
        <Box>
          <Button variant="outlined" disabled={removeKey} onClick={() => { setRemoveKey(true); setApiKey(""); }}>
            {t("ai.external.removeKey")}
          </Button>
        </Box>
      )}
      <Typography variant="subtitle2" color="text.secondary">
        {t("ai.external.models")}
      </Typography>
      {aiCapabilities.map((cap) => (
        <TextField key={cap} fullWidth label={t(`ai.capabilities.${cap}.title`)} value={models[cap] ?? ""} onChange={(e) => setModels({ ...models, [cap]: e.target.value })} helperText={t("ai.external.modelHelp")} autoComplete="off" />
      ))}
      {error && <Alert severity="error">{error}</Alert>}
      <Box>
        <Button type="submit" variant="contained" loading={saving}>
          {t("common.save")}
        </Button>
      </Box>
    </Box>
  );
}

/** Settings → IA: off, local (three one-click tiers) or an external OpenAI-compatible server. */
export default function AiSection() {
  const { t } = useTranslation();
  const settings = useAiSettings();
  const components = useComponents();
  const save = useSaveAiSettings();
  if (settings.isPending || components.isPending) return <LoadingState />;
  if (settings.isError) return <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />;
  if (components.isError) return <ErrorState error={components.error} onRetry={() => void components.refetch()} />;
  const s = settings.data;
  const items = components.data.items;
  const hasGpuBuild = items.some((i) => READY.includes(i.state) && (i.id === "llama-vulkan" || i.id === "llama-prism-vulkan"));
  const setMode = (mode: AiMode) => save.mutate({ ...inputOf(s), mode });

  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography variant="body2" color="text.secondary">
        {t("ai.intro")}
      </Typography>
      <RadioGroup row aria-label={t("ai.mode.label")} value={s.mode} onChange={(e) => setMode(e.target.value as AiMode)}>
        {(["off", "local", "external"] as const).map((m) => (
          <FormControlLabel key={m} value={m} control={<Radio />} label={t(`ai.mode.${m}`)} disabled={save.isPending} />
        ))}
      </RadioGroup>
      {save.isError && s.mode !== "external" && (
        <Alert severity="error" onClose={() => save.reset()}>
          {aiErrorMessage(t, save.error)}
        </Alert>
      )}
      {s.mode === "local" && <Tiers settings={s} items={items} />}
      {s.mode === "local" && hasGpuBuild && (
        <TextField select fullWidth label={t("ai.build.label")} helperText={t("ai.build.help")} value={s.local.build} disabled={save.isPending} onChange={(e) => save.mutate({ ...inputOf(s), local: { ...s.local, build: e.target.value as "cpu" | "vulkan" } })}>
          <MenuItem value="cpu">{t("ai.build.cpu")}</MenuItem>
          <MenuItem value="vulkan">{t("ai.build.vulkan")}</MenuItem>
        </TextField>
      )}
      {s.mode === "external" && <External settings={s} save={(input) => save.mutate(input)} saving={save.isPending} error={save.isError ? aiErrorMessage(t, save.error) : undefined} />}
      {s.mode !== "off" && <Capabilities settings={s} items={items} save={(input) => save.mutate(input)} saving={save.isPending} />}
    </Box>
  );
}
