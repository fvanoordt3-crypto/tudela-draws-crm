import { redirect } from "next/navigation";

// Colaboraciones now live in Proyectos (one pipeline for collabs, murals and services, Franco 18 Dec).
export default function CollabsPage() {
  redirect("/services");
}
