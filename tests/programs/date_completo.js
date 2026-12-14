const d = new Date(Date.UTC(2026, 11, 13, 23, 5, 9, 7));
console.log(d.toISOString(), d.toJSON(), d.getTime(), d.valueOf(), +d, d - new Date(Date.UTC(2026, 11, 13)), d > new Date(0));
console.log(d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
console.log(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCDay(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds(), d.getTimezoneOffset());
console.log(d.toDateString(), "|", d.toUTCString(), "|", d.toString().slice(0, 33));
console.log(String(d).slice(0, 24), `${d}`.slice(0, 15), d + 1 === d.toString() + "1", JSON.stringify({ d }));
const T = (l, o) => console.log(JSON.stringify(l), JSON.stringify(o), "=>", d.toLocaleString(l, { timeZone: "UTC", ...o }));
for (const l of ["en-US", "pt-BR"]) {
  T(l, {});
  console.log(l, d.toLocaleDateString(l, { timeZone: "UTC" }), "|", d.toLocaleTimeString(l, { timeZone: "UTC" }));
  T(l, { year: "numeric", month: "long", day: "numeric" });
  T(l, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  T(l, { year: "numeric", month: "short", day: "numeric" });
  T(l, { month: "2-digit", day: "2-digit", year: "numeric" });
  T(l, { hour: "2-digit", minute: "2-digit" });
  T(l, { hour: "numeric", minute: "2-digit", hour12: false });
  T(l, { month: "long" });
  T(l, { weekday: "short" });
  T(l, { year: "2-digit", month: "numeric", day: "numeric" });
  T(l, { month: "long", year: "numeric" });
  T(l, { month: "short", day: "numeric" });
  T(l, { hour: "numeric", minute: "numeric", second: "numeric", hour12: true });
  T(l, { dateStyle: "medium" });
  T(l, { dateStyle: "full", timeStyle: "short" });
}
console.log(d.toLocaleString() === d.toLocaleString(undefined, {}), typeof d.toLocaleDateString());
console.log(new Date(2026, 0, 31).getTime(), new Date("2026-02-30").getTime(), new Date("2026-12-13").getTime(), new Date("2026-12-13T10:00:00").getTime(), new Date("Dec 13, 2026 10:00:00").getTime(), new Date("2026/12/13").getTime(), new Date("12/13/2026").getTime(), new Date("Sun, 13 Dec 2026 10:00:00 GMT").getTime(), new Date("2026-12-13T10:00:00+02:00").getTime(), new Date("nonsense").getTime());
console.log(new Date("2026-12-13T10:00:00.123Z").getTime(), new Date("13 December 2026").getTime(), new Date("December 13, 2026 3:04 PM").getTime(), new Date("2026-12-13 10:20").getTime(), new Date(String(d)).getTime());
console.log(new Date(NaN), String(new Date(NaN)), new Date(8.64e15 + 1).getTime(), new Date(0), [new Date(0)], { a: new Date(1e12) }, new Date(2020, 1, 29, 12).toISOString());
const e = new Date(2026, 0, 31, 10); e.setMonth(1); console.log(e.getMonth(), e.getDate()); e.setDate(0); console.log(e.getDate());
e.setHours(25, 61, 61, 1001); console.log(e.getDate(), e.getHours(), e.getMinutes(), e.getSeconds(), e.getMilliseconds());
e.setFullYear(2030, 5, 15); console.log(e.getFullYear(), e.getMonth(), e.getDate()); e.setTime(0); console.log(e.getTime(), e.toISOString());
const u = new Date(Date.UTC(2000, 0, 1)); u.setUTCHours(30); console.log(u.toISOString(), Date.UTC(2000, 1), Date.UTC(99, 0), Date.parse("2000-01-01T00:00:00Z"));
console.log(new Date(d) - d, new Date(d.toISOString()).getTime() === d.getTime(), typeof Date.now(), Date.now() > 1.7e12, new Date(-1).toISOString(), new Date(-62198755200000).toISOString(), new Date(253402300800000).toISOString());
try { new Date(NaN).toISOString(); } catch (err) { console.log(err.name + ": " + err.message); }
const dias = Math.round((new Date("2026-12-25") - new Date("2026-12-13")) / 86400000); console.log(dias);
console.log([new Date(3), new Date(1), new Date(2)].sort((a, b) => a - b).map((x) => x.getTime()));
