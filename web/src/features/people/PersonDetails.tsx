import type { Person } from "@philotes/shared";
import { Box, Chip, Link, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { contactHref } from "./format";
import { GroupChips } from "./GroupChips";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper variant="outlined" component="section" sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

const wrap = { overflowWrap: "anywhere", whiteSpace: "pre-wrap" } as const;

/** The people feature's own sections of the Person page: contact details, custom fields, groups, how we met, notes. */
export function PersonDetails({ person }: { person: Person }) {
  const { t } = useTranslation();
  return (
    <>
      <Section title={t("people.person.contact")}>
        {person.contactPoints.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t("people.person.noContact")}
          </Typography>
        ) : (
          <List dense disablePadding aria-label={t("people.person.contact")}>
            {person.contactPoints.map((point) => {
              const href = contactHref(point.kind, point.value);
              const external = point.kind === "url" || point.kind === "social";
              return (
                <ListItem key={point.id} disableGutters>
                  <ListItemText
                    primary={
                      href ? (
                        <Link href={href} {...(external && { target: "_blank", rel: "noopener noreferrer" })} sx={wrap}>
                          {point.value}
                        </Link>
                      ) : (
                        <Box component="span" sx={wrap}>
                          {point.value}
                        </Box>
                      )
                    }
                    secondary={
                      <>
                        {[t(`people.kinds.${point.kind}`), point.label].filter(Boolean).join(" · ")}
                        {point.isPrimary && (
                          <Chip component="span" size="small" label={t("people.person.primary")} sx={{ ml: 1, height: 18 }} />
                        )}
                      </>
                    }
                  />
                </ListItem>
              );
            })}
          </List>
        )}
      </Section>

      {person.fields.length > 0 && (
        <Section title={t("people.person.fields")}>
          <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "minmax(0, auto) minmax(0, 1fr)", columnGap: 2, rowGap: 1 }}>
            {person.fields.map((field) => (
              <Box key={field.id} sx={{ display: "contents" }}>
                <Typography component="dt" variant="body2" color="text.secondary" sx={wrap}>
                  {field.label}
                </Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0, ...wrap }}>
                  {field.value}
                </Typography>
              </Box>
            ))}
          </Box>
        </Section>
      )}

      {person.groups.length > 0 && (
        <Section title={t("people.person.groups")}>
          <GroupChips groups={person.groups} />
        </Section>
      )}

      {person.howWeMet && (
        <Section title={t("people.person.howWeMet")}>
          <Typography variant="body2" sx={wrap}>
            {person.howWeMet}
          </Typography>
        </Section>
      )}

      {person.notes && (
        <Section title={t("people.person.notes")}>
          <Typography variant="body2" sx={wrap}>
            {person.notes}
          </Typography>
        </Section>
      )}
    </>
  );
}
