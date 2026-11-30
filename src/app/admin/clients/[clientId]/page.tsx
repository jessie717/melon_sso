import { ClientForm } from "@/components/client-form";

export const instant = false;

export default async function EditClientPage({
  params,
}: {
  params: Promise<{ clientId: string }>;
}) {
  const { clientId } = await params;
  return <ClientForm clientId={clientId} />;
}
