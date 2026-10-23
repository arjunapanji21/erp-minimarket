import { redirect } from "next/navigation"

/** Alias so Template 1 is discoverable alongside /template-2. */
export default function Template1Page() {
  redirect("/")
}
