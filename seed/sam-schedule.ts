/** Sam's rotation calendar as uploaded 2026-10-19 (15 days on, 13 off). Loaded once if no calendar was uploaded through Crew Mode. */
export const SAM_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Gemini//NONSGML Rotation Schedule//EN
BEGIN:VEVENT
SUMMARY:on rotation
DTSTART;VALUE=DATE:20260108
DTEND;VALUE=DATE:20260123
RRULE:FREQ=WEEKLY;INTERVAL=4;UNTIL=20261231
DESCRIPTION:Samantha Fenwick - 15 days on, 13 days off
END:VEVENT
END:VCALENDAR`;
