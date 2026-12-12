import type { IcloudAccount, IcloudCalendar, IcloudEvent, IcloudEventSeries } from "@philotes/shared";

export const ACCOUNT_ID = "01900000-0000-7000-8000-0000000000a1";
export const WORK_ID = "01900000-0000-7000-8000-0000000000c1";
export const HOME_ID = "01900000-0000-7000-8000-0000000000c2";
export const SHARED_ID = "01900000-0000-7000-8000-0000000000c3";
// base64url("dentist.ics"), base64url("trip.ics") and base64url("standup.ics").
export const DENTIST = "ZGVudGlzdC5pY3M";
export const TRIP = "dHJpcC5pY3M";
export const STANDUP = "c3RhbmR1cC5pY3M";

export const account = (over: Partial<IcloudAccount> = {}): IcloudAccount => ({
  id: ACCOUNT_ID,
  provider: "icloud",
  appleId: "ana@example.com",
  status: "active",
  lastErrorCode: null,
  createdAt: "2027-03-01T10:00:00.000Z",
  updatedAt: "2027-03-01T10:00:00.000Z",
  ...over,
});

export const calendar = (over: Partial<IcloudCalendar> = {}): IcloudCalendar => ({
  id: WORK_ID,
  accountId: ACCOUNT_ID,
  name: "Work",
  color: "#1e88e5",
  readOnly: false,
  shown: true,
  isDefault: true,
  ...over,
});

export const CALENDARS: IcloudCalendar[] = [
  calendar(),
  calendar({ id: HOME_ID, name: "Home", color: null, isDefault: false }),
  calendar({ id: SHARED_ID, name: "Family (shared)", color: "#43a047", readOnly: true, isDefault: false }),
];

export const event = (over: Partial<IcloudEvent> = {}): IcloudEvent => ({
  key: `${WORK_ID}/${DENTIST}/`,
  calendarId: WORK_ID,
  resource: DENTIST,
  title: "Dentist",
  location: null,
  allDay: false,
  start: "2027-02-12T14:00:00.000Z",
  end: "2027-02-12T15:00:00.000Z",
  startDate: null,
  endDate: null,
  firstDate: "2027-02-12",
  lastDate: "2027-02-12",
  recurring: false,
  recurrenceId: null,
  editable: true,
  ...over,
});

export const series = (over: Partial<IcloudEventSeries> = {}): IcloudEventSeries => ({
  calendarId: WORK_ID,
  resource: DENTIST,
  etag: '"e1"',
  uid: "dentist-1",
  title: "Dentist",
  location: "Main Street",
  notes: "Bring the card",
  allDay: false,
  start: "2027-02-12T14:00",
  end: "2027-02-12T15:00",
  startDate: null,
  endDate: null,
  repeat: null,
  repeatCustom: false,
  hasExceptions: false,
  editable: true,
  readOnlyReason: null,
  ...over,
});
