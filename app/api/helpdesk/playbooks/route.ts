import { withAuth } from "@/lib/api/with-auth"
import { listPlaybooks } from "@/lib/requests/playbooks"

export const runtime = "nodejs"

export const GET = withAuth(
  async () => Response.json({ playbooks: listPlaybooks() }),
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
