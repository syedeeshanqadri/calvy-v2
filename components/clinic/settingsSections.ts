export const SETTINGS_SECTIONS = [
  { href: "/dashboard/settings/clinic", title: "Clinic", hint: "Name, address, phone, map link and logo" },
  { href: "/dashboard/settings/doctors", title: "Doctors", hint: "Photo, specialty, fee, weekly sessions, tokens" },
  { href: "/dashboard/settings/booking", title: "Booking rules", hint: "How far ahead, and when booking closes" },
  { href: "/dashboard/settings/holidays", title: "Holidays and leave", hint: "A doctor's leave or the whole clinic closed" },
  { href: "/dashboard/settings/team", title: "Team", hint: "Doctor and reception logins" },
  { href: "/dashboard/settings/queue-control", title: "Queue control", hint: "Who runs the queue, and doctor notes for reception" },
  { href: "/dashboard/settings/general", title: "Business settings", hint: "Opening hours, slots, sessions, payments and everything else" },
  { href: "/dashboard/settings/notifications", title: "Notifications", hint: "Email, in-app and what you are told about" },
  { href: "/dashboard/alerts", title: "Phone alerts", hint: "Push alerts on this phone or computer" },
  { href: "/dashboard/contact", title: "Support", hint: "Write to the Calvy team" },
  { href: "/dashboard/billing", title: "Plan and billing", hint: "Your plan, invoices and Premium" },
] as const;
