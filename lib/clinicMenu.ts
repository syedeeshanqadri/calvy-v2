// The Free clinic menu (side panel on desktop, "Menu" sheet on phones): grouped, then the locked Premium group. Pure data: the components filter by who is signed in.
export type MenuIcon = "queue" | "reception" | "appointments" | "calendar" | "patients" | "doctors" | "services" | "availability" | "booking" | "website" | "all" | "clinic" | "notifications" | "team" | "billing" | "payments" | "support" | "analytics" | "expenses" | "offers" | "vip" | "whatsapp" | "tv" | "broadcasts";
export interface MenuItem { label: string; href: string; icon: MenuIcon; ownerOnly?: boolean; flag?: "payments" }
export interface MenuGroup { title: string; items: MenuItem[] }

export const CLINIC_MENU: MenuGroup[] = [
  { title: "Today", items: [
    { label: "Queue", href: "/dashboard/queue", icon: "queue" },
    { label: "Reception", href: "/dashboard/reception", icon: "reception" },
    { label: "Appointments", href: "/dashboard/appointments", icon: "appointments" },
    { label: "Calendar", href: "/dashboard/calendar", icon: "calendar" },
  ] },
  { title: "Patients", items: [{ label: "Patients", href: "/dashboard/clients", icon: "patients" }] },
  { title: "Clinic setup", items: [
    { label: "Doctors & staff", href: "/dashboard/staff", icon: "doctors", ownerOnly: true },
    { label: "Services", href: "/dashboard/services", icon: "services" },
    { label: "Availability", href: "/dashboard/settings/doctors", icon: "availability", ownerOnly: true },
    { label: "Booking page", href: "/dashboard/booking-page", icon: "booking", ownerOnly: true },
    { label: "Website", href: "/dashboard/website", icon: "website" },
  ] },
  { title: "Settings", items: [
    { label: "All settings", href: "/dashboard/settings", icon: "all", ownerOnly: true },
    { label: "Clinic profile", href: "/dashboard/settings/clinic", icon: "clinic", ownerOnly: true },
    { label: "Notifications", href: "/dashboard/settings/notifications", icon: "notifications" },
    { label: "Team", href: "/dashboard/settings/team", icon: "team", ownerOnly: true },
    { label: "Payments", href: "/dashboard/payments", icon: "payments", ownerOnly: true, flag: "payments" },
    { label: "Billing", href: "/dashboard/billing", icon: "billing", ownerOnly: true },
  ] },
  { title: "Support", items: [{ label: "Support", href: "/dashboard/contact", icon: "support" }] },
];

/** Locked on Free: shown with a small lock and "Premium · coming soon", never a link. */
export const PREMIUM_MENU: { label: string; icon: MenuIcon; slug: string }[] = [
  { label: "Revenue & analytics", icon: "analytics", slug: "analytics" },
  { label: "Expenses", icon: "expenses", slug: "expenses" },
  { label: "Offers & coupons", icon: "offers", slug: "offers" },
  { label: "VIP tokens", icon: "vip", slug: "vip-tokens" },
  { label: "WhatsApp", icon: "whatsapp", slug: "whatsapp" },
  { label: "TV display", icon: "tv", slug: "tv-display" },
  { label: "Broadcasts", icon: "broadcasts", slug: "broadcasts" },
];
