import { redirect } from "next/navigation";
import {
  AdminAuthenticationError,
  AdminAuthorizationError,
  requireAdmin,
} from "../../lib/server/admin-auth.js";
import GenealogyPasswordForm from "./password-form";

export const dynamic = "force-dynamic";

export default async function GenealogyAdminPage() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof AdminAuthenticationError || error instanceof AdminAuthorizationError) {
      redirect("/login");
    }
    throw error;
  }
  return (
    <GenealogyPasswordForm />
  );
}
