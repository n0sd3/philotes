import { componentGroups, type ComponentGroup, type ComponentId, type ComponentItem } from "@philotes/shared";
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, LinearProgress, Link, List, ListItem, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BaseModal } from "../../components/BaseModal";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { fileSize } from "../conversations/format";
import { useComponents, useComponentWrites } from "./api";
import { componentErrorMessage } from "./errors";

const BUSY: ComponentItem["state"][] = ["installing", "queued"];

function Licences({ item }: { item: ComponentItem }) {
  return (
    <>
      {item.licences.map((l, i) => (
        <span key={l.name}>
          {i > 0 && ", "}
          {l.url ? (
            <Link href={l.url} target="_blank" rel="noopener noreferrer" sx={{ color: "brand.text" }}>
              {l.name}
            </Link>
          ) : (
            l.name
          )}
        </span>
      ))}
    </>
  );
}

function Progress({ item }: { item: ComponentItem }) {
  const { t, i18n } = useTranslation();
  const p = item.progress;
  const known = p?.totalBytes != null && p.totalBytes > 0;
  const label = t(`components.phase.${p?.phase ?? "download"}`);
  return (
    <Box sx={{ mt: 1 }}>
      <LinearProgress
        variant={known ? "determinate" : "indeterminate"}
        value={known ? Math.min(100, Math.round((p.receivedBytes / p.totalBytes!) * 100)) : undefined}
        aria-label={t("components.progressNamed", { name: t(`components.items.${item.id}.title`) })}
      />
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
        {known ? t("components.progressBytes", { phase: label, done: fileSize(p.receivedBytes, i18n.language), total: fileSize(p.totalBytes!, i18n.language) }) : label}
      </Typography>
    </Box>
  );
}

function Row({ item, titleOf, onInstall, onCancel, onRemove, disabled }: { item: ComponentItem; titleOf: (id: string) => string; onInstall: () => void; onCancel: () => void; onRemove: () => void; disabled: boolean }) {
  const { t, i18n } = useTranslation();
  const title = titleOf(item.id);
  const meta = [item.version, item.size !== null && fileSize(item.size, i18n.language)].filter(Boolean).join(" · ");
  const failedProcess = item.process?.state === "failed";
  return (
    <ListItem disableGutters sx={{ flexWrap: "wrap", gap: 1, alignItems: "flex-start" }}>
      <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
          <Typography variant="body1" sx={{ overflowWrap: "anywhere" }}>
            {title}
          </Typography>
          {item.untested && <Chip size="small" label={t("components.untested")} />}
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {t(`components.items.${item.id}.description`)}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
          {meta} · <Licences item={item} />
        </Typography>
        {item.needs.length > 0 && item.state !== "installed" && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
            {t("components.needs", { names: item.needs.map(titleOf).join(", ") })}
          </Typography>
        )}
        {item.neededBy.length > 0 && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
            {t("components.neededBy", { names: item.neededBy.map(titleOf).join(", ") })}
          </Typography>
        )}
        {item.bridgeLink && item.bridgeLink !== "none" && item.state === "installed" && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
            {t(`components.bridgeLink.${item.bridgeLink}`)}
          </Typography>
        )}
        {item.state === "unavailable" && (
          <Typography variant="body2" color="text.secondary" role="status" sx={{ overflowWrap: "anywhere" }}>
            {t("components.state.unavailable", { reason: t(`components.unavailable.${item.unavailableReason ?? "no_build"}`) })}
          </Typography>
        )}
        {item.state !== "unavailable" && item.state !== "installing" && item.state !== "not_installed" && item.state !== "failed" && (
          <Typography variant="body2" color="text.secondary" role="status">
            {t(`components.state.${item.state}`)}
          </Typography>
        )}
        {item.state === "installing" && <Progress item={item} />}
        {item.state === "failed" && (
          <Typography variant="body2" color="error" role="status" sx={{ overflowWrap: "anywhere" }}>
            {t("components.state.failed", { reason: t(`components.failure.${item.failure?.reason ?? "network"}`) })}
          </Typography>
        )}
        {failedProcess && (
          <Box role="status">
            <Typography variant="body2" color="error">
              {t("components.processFailed")}
            </Typography>
            <Typography variant="caption" color="text.secondary" component="pre" sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {item.process?.stderrTail.join("\n")}
            </Typography>
          </Box>
        )}
      </Box>
      <Box sx={{ display: "flex", flexShrink: 0, gap: 1 }}>
        {(item.state === "not_installed" || item.state === "failed") && (
          <Button variant="outlined" disabled={disabled} aria-label={t("components.actions.installNamed", { name: title })} onClick={onInstall}>
            {t(item.state === "failed" ? "components.actions.retry" : "components.actions.install")}
          </Button>
        )}
        {BUSY.includes(item.state) && (
          <Button variant="outlined" aria-label={t("components.actions.cancelNamed", { name: title })} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
        {(item.state === "installed" || item.state === "restart_needed") && item.neededBy.length === 0 && (
          <Button variant="outlined" disabled={disabled} aria-label={t("components.actions.removeNamed", { name: title })} onClick={onRemove}>
            {t("components.actions.remove")}
          </Button>
        )}
      </Box>
    </ListItem>
  );
}

/** Before installing a part that carries other licences (the WhatsApp connector's GPL-3.0 dependency): the owner reads them first. */
function LicenceDialog({ item, title, loading, onConfirm, onClose }: { item: ComponentItem; title: string; loading: boolean; onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <BaseModal open title={t("components.licences.title", { name: title })} confirmText={t("components.actions.install")} loading={loading} onConfirm={onConfirm} onClose={onClose}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t("components.licences.intro")}
      </Typography>
      {item.licences.map((l) => (
        <Box key={l.name} sx={{ mb: 2 }}>
          <Typography variant="subtitle2" component="h3">
            {l.url ? (
              <Link href={l.url} target="_blank" rel="noopener noreferrer" sx={{ color: "brand.text" }}>
                {l.name}
              </Link>
            ) : (
              l.name
            )}
          </Typography>
          {l.packages.length > 0 && (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
              {l.packages.join(", ")}
            </Typography>
          )}
        </Box>
      ))}
    </BaseModal>
  );
}

function RemoveDialog({ item, title, loading, error, onConfirm, onClose }: { item: ComponentItem; title: string; loading: boolean; error?: string; onConfirm: (deleteData: boolean) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [deleteData, setDeleteData] = useState(false);
  return (
    <BaseModal open title={t("components.remove.title", { name: title })} confirmText={t("components.actions.remove")} destructive loading={loading} onConfirm={() => onConfirm(deleteData)} onClose={onClose} fullWidth={false} maxWidth="xs">
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
        {t("components.remove.message")}
      </Typography>
      {item.id === "icloud-bridge" && (
        <FormControlLabel sx={{ mt: 2 }} control={<Checkbox checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} />} label={t("components.remove.deleteData")} />
      )}
      {error && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {error}
        </Alert>
      )}
    </BaseModal>
  );
}

/** Settings → Componentes: the optional parts, grouped by purpose. Nothing is fetched or installed without a click. */
export default function ComponentsSection() {
  const { t, i18n } = useTranslation();
  const components = useComponents();
  const { install, cancel, remove } = useComponentWrites();
  const [licensing, setLicensing] = useState<ComponentItem | null>(null);
  const [removing, setRemoving] = useState<ComponentItem | null>(null);
  const titleOf = (id: string) => t(`components.items.${id}.title`);
  const msg = (e: unknown) => componentErrorMessage(t, e, i18n.language, titleOf);

  if (components.isPending) return <LoadingState />;
  if (components.isError) return <ErrorState error={components.error} onRetry={() => void components.refetch()} />;
  const { items, freeBytes } = components.data;
  if (items.length === 0) return <EmptyState title={t("components.empty")} />;

  const start = (item: ComponentItem) => {
    install.reset();
    if (item.licences.some((l) => l.packages.length > 0)) setLicensing(item);
    else install.mutate(item.id);
  };
  const closeRemove = () => {
    setRemoving(null);
    remove.reset();
  };
  const groups = componentGroups.map((g) => [g, items.filter((i) => i.group === g)] as [ComponentGroup, ComponentItem[]]).filter(([, list]) => list.length > 0);
  const failure = install.isError ? install.error : cancel.isError ? cancel.error : null;

  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t("components.intro")}
        {freeBytes !== null && ` ${t("components.freeSpace", { size: fileSize(freeBytes, i18n.language) })}`}
      </Typography>
      {failure && (
        <Alert severity="error" onClose={() => (install.isError ? install : cancel).reset()} sx={{ mb: 2 }}>
          {msg(failure)}
        </Alert>
      )}
      {groups.map(([group, list]) => (
        <Box key={group} sx={{ mb: 2 }}>
          <Typography variant="subtitle2" color="text.secondary" id={`components-group-${group}`}>
            {t(`components.groups.${group}`)}
          </Typography>
          <List aria-labelledby={`components-group-${group}`}>
            {list.map((item) => (
              <Row
                key={item.id}
                item={item}
                titleOf={titleOf}
                disabled={install.isPending}
                onInstall={() => start(item)}
                onCancel={() => cancel.mutate(item.id as ComponentId)}
                onRemove={() => setRemoving(item)}
              />
            ))}
          </List>
        </Box>
      ))}
      {licensing && (
        <LicenceDialog
          item={licensing}
          title={titleOf(licensing.id)}
          loading={install.isPending}
          onClose={() => setLicensing(null)}
          onConfirm={() => install.mutate(licensing.id, { onSettled: () => setLicensing(null) })}
        />
      )}
      {removing && (
        <RemoveDialog
          item={removing}
          title={titleOf(removing.id)}
          loading={remove.isPending}
          error={remove.isError ? msg(remove.error) : undefined}
          onClose={closeRemove}
          onConfirm={(deleteData) => remove.mutate({ id: removing.id, deleteData }, { onSuccess: closeRemove })}
        />
      )}
    </>
  );
}
