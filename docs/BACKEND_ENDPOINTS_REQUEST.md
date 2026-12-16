# Backend request — Athar Dashboard

What the dashboard (frontend) still needs from the API, **in priority order**.
All endpoints are under the same auth as the other `/api/admin/*` routes (`Authorization: Bearer <token>`, page permissions as in the docs).

Already working and used by the dashboard (no change needed):
`GET /api/admin/bookings` · `GET /api/admin/bookings/{id}` · `PATCH /api/admin/bookings/{id}` (status / paymentStatus / paymentMethod) · `PATCH /api/admin/bookings/{id}/cancel` · `/api/moderators` (GET / POST / PATCH / DELETE)

---

## 1. Auto-cancel bookings whose time has passed  *(job, no new route)*

A **pending** booking (never accepted) whose `visitDate + startTime` is in the past must be cancelled by the server itself, even if nobody has the dashboard open.

- Run every minute (cron / scheduler).
- Set `bookingStatus = "cancelled"`, `paymentStatus = "refunded"` (if it was paid), `cancelReason = "Auto-cancelled: booking time has passed"`, `cancelledBy = "system"`.
- Send the visitor the same notification as the manual cancel.
- A booking with a date but no time expires at the end of that day.
- Confirmed bookings in the past are **not** cancelled (they are finished visits → `completed`).

The dashboard also tries `PATCH /api/admin/bookings/{id}/cancel` for these every minute while it is open, so please make sure that route **accepts past pending bookings** (today it may answer `400 Already cancelled / used`).

## 2. `GET /api/admin/stats` — response format

The dashboard cards read this. Please return (numbers, not strings):

```json
{
  "totalVisitors": 120,
  "totalBookings": 45,
  "revenue": 18500,
  "visitorsChange": 12,
  "bookingsChange": 8,
  "revenueChange": -3
}
```

- Count **confirmed** bookings only. **Cancelled / refunded bookings must not be counted** (a cancelled booking disappears from the dashboard numbers).
- `totalVisitors` = distinct visitors of the confirmed bookings.
- `revenue` in EGP = sum of `totalPrice` of confirmed, non-refunded bookings.
- `*Change` = percentage change vs the previous period (integer, may be negative).
- Optional `?museumId=` already in the docs.

## 3. `GET /api/admin/robots` — response format

```json
{
  "robots": [
    {
      "id": 1,
      "name": "RoboGuide 01",
      "status": "tour",
      "online": true,
      "battery": 87,
      "lastSeenAt": "2026-12-05T10:42:10Z",
      "museumId": 1
    }
  ]
}
```

- `status` is one of: `tour` · `paused` · `returning` · `charging` · `offline`.
- `online` = `false` when the robot has not reported for ~30 s (then `status: "offline"`, `battery: null`).
- `battery` = integer 0–100.
- `id` must match the robot ids the dashboard uses (1, 2, …).

## 4. `GET /api/admin/robots/{id}` — response format

```json
{
  "robot": { "id": 1, "name": "RoboGuide 01", "status": "tour", "online": true, "battery": 87, "lastSeenAt": "2026-12-05T10:42:10Z" },
  "tours": [
    { "id": 301, "bookingId": 77, "startedAt": "2026-12-05T10:00:00Z", "endedAt": "2026-12-05T10:35:00Z", "status": "completed" }
  ],
  "tracking": [
    { "x": 560, "y": 485, "battery": 86, "recordedAt": "2026-12-05T10:41:50Z" }
  ]
}
```

- `tours`: last 20, newest first. `tracking`: last 50, newest first. `x` / `y` use the same map coordinates as the live map (viewBox 1345×896).

## 5. Editing a booking from the dashboard  *(extend `PATCH /api/admin/bookings/{id}`)*

Today the route only saves `status`, `paymentStatus`, `paymentMethod` and ignores the rest. The dashboard's "Edit Details" would also like to save:

```json
{
  "visitDate": "2026-12-12",
  "startTime": "11:00",
  "numPeople": 3,
  "contact": { "name": "Osama Omran", "phone": "+201001234567", "email": "osama@example.com", "country": "Russia" }
}
```

- Re-check availability before changing date / time / people (same rules as `GET /api/bookings/availability`).
- Recalculate `totalPrice` when `numPeople` changes and return the new value.
- Return the updated booking (same shape as `GET /api/admin/bookings/{id}`).
- Must not allow editing a **cancelled** booking → `400 { "message": "Booking is cancelled" }`.

## 6. Cancel + refund — behaviour to confirm

`PATCH /api/admin/bookings/{id}/cancel` `{ "reason": "..." }`

- Does it really **refund** the payment, or only change the status? The dashboard shows every cancelled booking as "Refunded".
- Please return the updated booking: `{ "bookingStatus": "cancelled", "paymentStatus": "refunded", "refundedAmount": 150 }`.
- Already cancelled → `400` with a clear `message` (the dashboard shows it to the admin).

## 7. Accepted values & list fields

- **`paymentMethod`** accepted by `PATCH /api/admin/bookings/{id}`: the dashboard sends `cash`, `visa`, `wallet`, `apple_pay`. Please confirm (or tell us the real values).
- **`GET /api/admin/bookings`** items should always contain: `id`, `bookingStatus` (`pending|confirmed|cancelled`), `paymentStatus`, `paymentMethod`, `tourType` (`regular|self_guided|robot`), `visitDate`, `startTime`, `numPeople`, `totalPrice`, and `contact: { name, phone, email, country }`.
- `GET /api/bookings/countries` (public) is not needed by the dashboard right now.
