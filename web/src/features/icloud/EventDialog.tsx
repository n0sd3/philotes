import {
  icloudEventCreateInputSchema,
  icloudEventUpdateInputSchema,
  ICLOUD_EVENT_LIMITS,
  icloudWeekdays,
  type IcloudWeekday,
  type IcloudCalendar,
  type IcloudEvent,
  type IcloudEventCreateInput,
  type IcloudEventSeries,
  type IcloudEventUpdateInput,
} from "@philotes/shared";
import { Alert, Box, Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from "@mui/material";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import { BaseModal } from "../../components/BaseModal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { LoadingState } from "../../components/LoadingState";
import { formatDay } from "../dates/format";
import { useDeleteIcloudEvent, useIcloudSeries, useSaveIcloudEvent } from "./api";
import { CalendarDot } from "./CalendarDot";
import { errorCode, icloudErrorMessage } from "./errors";
import { eventTimeText, exclusiveEnd, joinDateTime, lastDayOf, splitDateTime } from "./events";
import { NO_REPEAT, repeatToValues, type RepeatValues, valuesToRepeat } from "./repeat";
import { RepeatFields } from "./RepeatFields";

export type EventTarget = { kind: "create" } | { kind: "open"; event: IcloudEvent };

type Props = {
  target: EventTarget;
  calendars: IcloudCalendar[];
  /** `YYYY-MM-DD`, in the account zone: the day a new event starts on. */
  today: string;
  onClose: () => void;
  /** The event no longer exists in iCloud: the page says so and reads the month again. */
  onGone: () => void;
};

/** Opening an event reads its series first (its etag guards the write); a new event needs nothing. Mount it only while open. */
export function EventDialog({ target, calendars, today, onClose, onGone }: Props) {
  const { t } = useTranslation();
  const event = target.kind === "open" ? target.event : null;
  const series = useIcloudSeries(event?.calendarId ?? "", event?.resource ?? "", event !== null);
  const [revision, setRevision] = useState(0);
  const [changed, setChanged] = useState(false);
  // The refetch after a conflict failed: the form on screen is out of date, so it is replaced by the error until a read works.
  const [stale, setStale] = useState(false);
  const gone = !!series.error && errorCode(series.error) === "ICLOUD_NOT_FOUND";
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);

  if (target.kind === "create") {
    return <EventForm calendars={calendars} today={today} series={null} occurrence={null} changed={false} onConflict={() => {}} onClose={onClose} onGone={onGone} />;
  }
  const data = series.data;
  const reload = () =>
    void series.refetch().then((r) => {
      setStale(r.isError);
      if (!r.isError) {
        setChanged(true);
        setRevision((n) => n + 1);
      }
    });
  if (data?.editable && !stale) {
    return (
      <EventForm
        key={`${data.etag}:${revision}`}
        calendars={calendars}
        today={today}
        series={data}
        occurrence={target.event}
        changed={changed}
        // The write was refused because the event moved on: the form takes what is in iCloud now.
        onConflict={reload}
        onClose={onClose}
        onGone={onGone}
      />
    );
  }
  // One dialog for loading, failing and the read-only view, so it does not reopen when the event arrives.
  return (
    <BaseModal open title={(data?.title || target.event.title) || t("icloud.noTitle")} onClose={onClose}>
      {data && !stale ? (
        <ReadOnlyBody series={data} occurrence={target.event} calendar={calendars.find((c) => c.id === target.event.calendarId)} />
      ) : series.isError && !gone ? (
        <ErrorState error={series.error} message={icloudErrorMessage(t, series.error)} onRetry={stale ? reload : () => void series.refetch()} />
      ) : (
        <LoadingState />
      )}
    </BaseModal>
  );
}

function ReadOnlyBody({ series, occurrence, calendar }: { series: IcloudEventSeries; occurrence: IcloudEvent; calendar: IcloudCalendar | undefined }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const when = `${formatDay(occurrence.firstDate, i18n.language, { dateStyle: "full" })} · ${eventTimeText(occurrence, i18n.language, timeZone, t("icloud.allDay"))}`;
  return (
    <Stack spacing={2}>
      <Alert severity="info">{t(`icloud.readOnly.${series.readOnlyReason ?? "unsupported"}`)}</Alert>
      <Field label={t("icloud.event.when")}>{when}</Field>
      {series.location && <Field label={t("icloud.event.location")}>{series.location}</Field>}
      {series.notes && (
        <Field label={t("icloud.event.notes")} pre>
          {series.notes}
        </Field>
      )}
      <Field label={t("icloud.event.calendar")}>
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
          <CalendarDot color={calendar?.color} />
          {calendar?.name ?? t("icloud.calendar.calendarFallback")}
        </Box>
      </Field>
    </Stack>
  );
}

function Field({ label, children, pre = false }: { label: string; children: ReactNode; pre?: boolean }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" component="p">
        {label}
      </Typography>
      <Typography variant="body1" component="div" sx={{ overflowWrap: "anywhere", whiteSpace: pre ? "pre-wrap" : undefined }}>
        {children}
      </Typography>
    </Box>
  );
}

type Values = {
  title: string;
  location: string;
  notes: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  /** All-day: the last day (the API's end is exclusive). */
  endDate: string;
  endTime: string;
  calendarId: string;
  repeat: RepeatValues;
};

function initialValues(series: IcloudEventSeries | null, today: string, calendarId: string): Values {
  if (!series) {
    return { title: "", location: "", notes: "", allDay: false, startDate: today, startTime: "09:00", endDate: today, endTime: "10:00", calendarId, repeat: NO_REPEAT };
  }
  const start = splitDateTime(series.start);
  const end = splitDateTime(series.end ?? series.start, "10:00");
  const startDate = series.startDate ?? start.date;
  return {
    title: series.title,
    location: series.location ?? "",
    notes: series.notes ?? "",
    allDay: series.allDay,
    startDate: series.allDay ? startDate : start.date,
    startTime: start.time,
    endDate: series.allDay ? (series.endDate ? lastDayOf(series.endDate) : startDate) : end.date,
    endTime: end.time,
    calendarId,
    repeat: repeatToValues(series.repeat),
  };
}

const weekdayOf = (date: string): IcloudWeekday => icloudWeekdays[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;

/** Timed to all-day: an end at exactly 00:00 does not touch that day, so the last day is the one before. */
const toAllDayEnd = (v: Values) => (v.endTime === "00:00" && v.endDate > v.startDate ? { endDate: lastDayOf(v.endDate) } : {});

type Problems = Partial<Record<string, true>>;

function EventForm({ calendars, today, series, occurrence, changed, onConflict, onClose, onGone }: Omit<Props, "target"> & { series: IcloudEventSeries | null; occurrence: IcloudEvent | null; changed: boolean; onConflict: () => void }) {
  const { t } = useTranslation();
  const writable = calendars.filter((c) => !c.readOnly);
  const first = (series && occurrence?.calendarId) || writable.find((c) => c.isDefault)?.id || writable[0]?.id || "";
  // The same uid for every retry of this dialog: a create whose answer was lost cannot make a second event.
  const [uid] = useState(() => crypto.randomUUID());
  const [initial] = useState(() => initialValues(series, today, first));
  const [values, setValues] = useState(initial);
  const [repeatTouched, setRepeatTouched] = useState(false);
  // Until the owner picks weekdays himself, a weekly rule follows the start date.
  const [daysPicked, setDaysPicked] = useState(initial.repeat.weekdays.length > 0);
  const repeatValues = daysPicked ? values.repeat : { ...values.repeat, weekdays: [weekdayOf(values.startDate)] };
  const [changingCustom, setChangingCustom] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (change: Partial<Values>) => setValues({ ...values, ...change });

  const fail = (error: Error) => {
    const code = errorCode(error);
    if (code === "ICLOUD_EVENT_CHANGED" && series) {
      setConfirmDelete(false);
      onConflict();
    } else if (code === "ICLOUD_NOT_FOUND") onGone();
  };
  const save = useSaveIcloudEvent(onClose, fail);
  const remove = useDeleteIcloudEvent(onClose, fail);

  const exceptions = series?.hasExceptions ?? false;
  const recurring = !!series && (occurrence?.recurring || series.repeat !== null || series.repeatCustom);
  const customKept = !!series?.repeatCustom && !changingCustom;
  const calendar = calendars.find((c) => c.id === (series ? occurrence?.calendarId : values.calendarId));
  const dirty = JSON.stringify(values) !== JSON.stringify(initial) || repeatTouched;

  const submit = () => {
    const base = {
      title: values.title,
      // An update names text only when the owner changed it: the schema trims, and a trimmed copy would rewrite what iCloud holds.
      ...(!series || values.location !== initial.location ? { location: values.location || null } : {}),
      ...(!series || values.notes !== initial.notes ? { notes: values.notes || null } : {}),
      ...(values.allDay
        ? { allDay: true as const, startDate: values.startDate, endDate: exclusiveEnd(values.endDate) }
        : { allDay: false as const, start: joinDateTime(values.startDate, values.startTime), end: joinDateTime(values.endDate, values.endTime) }),
    };
    const repeat = valuesToRepeat(repeatValues);
    if (series) {
      const input = { ...base, etag: series.etag ?? "", ...(repeatTouched && { repeat }) };
      const parsed = icloudEventUpdateInputSchema.safeParse(input);
      if (!parsed.success || !series.etag) return setProblems(parsed.success ? {} : invalidFields(parsed.error));
      setProblems({});
      save.mutate({ calendarId: series.calendarId, resource: series.resource, input: parsed.data as IcloudEventUpdateInput });
    } else {
      const parsed = icloudEventCreateInputSchema.safeParse({ ...base, uid, repeat });
      if (!parsed.success) return setProblems(invalidFields(parsed.error));
      setProblems({});
      save.mutate({ calendarId: values.calendarId, resource: null, input: parsed.data as IcloudEventCreateInput });
    }
  };

  const saveError = save.error && ["ICLOUD_EVENT_CHANGED", "ICLOUD_NOT_FOUND"].every((c) => errorCode(save.error) !== c)
    ? errorCode(save.error) === "ICLOUD_TIMEOUT" && !series
      ? `${icloudErrorMessage(t, save.error)} ${t("icloud.event.timeoutCreate")}`
      : icloudErrorMessage(t, save.error)
    : undefined;
  const endProblem = !!problems.end || !!problems.endDate;
  const startProblem = !!problems.start || !!problems.startDate;
  const timesLocked = exceptions;

  return (
    <>
    <FormDialog
      open
      title={t(series ? "icloud.event.editTitle" : "icloud.event.createTitle")}
      submitLabel={t("icloud.event.save")}
      loading={save.isPending}
      dirty={dirty}
      error={saveError}
      onSubmit={submit}
      onClose={onClose}
      startAction={
        series && (
          <Button variant="outlined" color="error" onClick={() => setConfirmDelete(true)} disabled={save.isPending}>
            {t("icloud.event.delete")}
          </Button>
        )
      }
    >
      {changed && <Alert severity="warning">{t("icloud.event.changedNotice")}</Alert>}
      {recurring && <Alert severity="info">{t("icloud.event.seriesNotice")}</Alert>}
      {exceptions && <Alert severity="warning">{t("icloud.event.exceptionsNotice")}</Alert>}
      <TextField
        label={t("icloud.event.title")}
        value={values.title}
        onChange={(e) => set({ title: e.target.value })}
        error={!!problems.title}
        helperText={problems.title ? t("icloud.event.titleRequired") : undefined}
        slotProps={{ htmlInput: { maxLength: ICLOUD_EVENT_LIMITS.title } }}
        required
        fullWidth
        autoFocus
      />
      <FormControlLabel
        label={t("icloud.event.allDay")}
        control={<Switch checked={values.allDay} disabled={timesLocked} onChange={(e) => set({ allDay: e.target.checked, ...(e.target.checked && toAllDayEnd(values)) })} />}
      />
      {recurring && <Typography variant="caption" color="text.secondary">{t("icloud.event.firstOccurrence")}</Typography>}
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 2 }}>
        <TextField
          type="date"
          label={t("icloud.event.startDate")}
          value={values.startDate}
          onChange={(e) => set({ startDate: e.target.value, ...(e.target.value > values.endDate && { endDate: e.target.value }) })}
          error={startProblem}
          helperText={startProblem ? t("icloud.event.dateInvalid") : undefined}
          disabled={timesLocked}
          slotProps={{ inputLabel: { shrink: true } }}
          fullWidth
        />
        {!values.allDay && (
          <TextField
            type="time"
            label={t("icloud.event.startTime")}
            value={values.startTime}
            onChange={(e) => set({ startTime: e.target.value })}
            error={startProblem}
            disabled={timesLocked}
            slotProps={{ inputLabel: { shrink: true } }}
            fullWidth
          />
        )}
        <TextField
          type="date"
          label={t("icloud.event.endDate")}
          value={values.endDate}
          onChange={(e) => set({ endDate: e.target.value })}
          error={endProblem}
          helperText={endProblem ? t("icloud.event.endBeforeStart") : undefined}
          disabled={timesLocked}
          slotProps={{ inputLabel: { shrink: true } }}
          fullWidth
        />
        {!values.allDay && (
          <TextField
            type="time"
            label={t("icloud.event.endTime")}
            value={values.endTime}
            onChange={(e) => set({ endTime: e.target.value })}
            error={endProblem}
            disabled={timesLocked}
            slotProps={{ inputLabel: { shrink: true } }}
            fullWidth
          />
        )}
      </Box>
      <TextField label={t("icloud.event.location")} value={values.location} onChange={(e) => set({ location: e.target.value })} slotProps={{ htmlInput: { maxLength: ICLOUD_EVENT_LIMITS.location } }} fullWidth />
      <TextField
        label={t("icloud.event.notes")}
        value={values.notes}
        onChange={(e) => set({ notes: e.target.value })}
        slotProps={{ htmlInput: { maxLength: ICLOUD_EVENT_LIMITS.notes } }}
        multiline
        minRows={2}
        fullWidth
      />
      {series ? (
        <Field label={t("icloud.event.calendar")}>
          <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
            <CalendarDot color={calendar?.color} />
            {calendar?.name ?? t("icloud.calendar.calendarFallback")}
          </Box>
        </Field>
      ) : (
        <TextField select label={t("icloud.event.calendar")} value={values.calendarId} onChange={(e) => set({ calendarId: e.target.value })} fullWidth>
          {writable.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {customKept ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
          <Typography variant="body2" sx={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>
            {t("icloud.event.custom")}
          </Typography>
          <Button
            variant="outlined"
            disabled={timesLocked}
            onClick={() => {
              setChangingCustom(true);
              setRepeatTouched(true);
              set({ repeat: NO_REPEAT });
            }}
          >
            {t("icloud.event.changeRepeat")}
          </Button>
        </Box>
      ) : (
        <RepeatFields
          value={repeatValues}
          disabled={timesLocked}
          invalid={!!problems.repeat}
          onChange={(repeat) => {
            setRepeatTouched(true);
            if (repeat.weekdays.join() !== repeatValues.weekdays.join()) setDaysPicked(true);
            set({ repeat });
          }}
        />
      )}
    </FormDialog>
      <ConfirmDialog
        open={confirmDelete}
        title={t("icloud.event.deleteTitle")}
        message={t(recurring ? "icloud.event.deleteSeriesMessage" : "icloud.event.deleteMessage")}
        confirmLabel={t("icloud.event.deleteConfirm")}
        destructive
        loading={remove.isPending}
        error={remove.error && errorCode(remove.error) !== "ICLOUD_EVENT_CHANGED" ? icloudErrorMessage(t, remove.error) : undefined}
        onConfirm={() => series?.etag && remove.mutate({ calendarId: series.calendarId, resource: series.resource, etag: series.etag })}
        onClose={() => {
          setConfirmDelete(false);
          remove.reset();
        }}
      />
    </>
  );
}
