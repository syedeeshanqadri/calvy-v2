import { requireAdminPage } from "@/lib/admin/auth";
import { GlassGallery } from "./GlassGallery";

export const metadata = { title: "Glass design system | Calvy Admin" };

// Every glass component in one place, for looking at the design on a phone and a desktop. Admin only (the admin layout answers 404 to anyone else).
export default async function GlassGalleryPage() {
  await requireAdminPage();
  return <GlassGallery />;
}
