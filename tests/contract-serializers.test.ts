import assert from "node:assert/strict"
import { test } from "node:test"
import { serializeContract } from "../lib/contract-serializers"

test("an active contract stays active when it has an unsubmitted document draft", () => {
  const createdAt = new Date("2026-08-21T00:00:00.000Z")
  const contract = {
    id: "contract-1",
    contractNumber: "ETRO-001",
    premiseId: "premise-1",
    tenantId: "tenant-1",
    startDate: createdAt,
    endDate: new Date("2027-08-21T00:00:00.000Z"),
    monthlyRent: 100000,
    status: "ACTIVE",
    tenant: {
      id: "tenant-1",
      firstName: "Иван",
      lastName: "Иванов",
      email: "tenant@example.ru",
      role: "TENANT",
    },
    premise: {
      id: "premise-1",
      buildingId: "building-1",
      number: "101",
      title: "Офис 101",
      floor: 1,
      area: 50,
      status: "OCCUPIED",
      monthlyRent: 100000,
      description: "",
      isArchived: false,
      building: {
        id: "building-1",
        name: "БЦ ЭТРО",
        address: "Планетная, 30",
      },
    },
    documents: [
      {
        id: "document-1",
        contractId: "contract-1",
        type: "CONTRACT",
        title: "Договор аренды",
        fileUrl: "/uploads/contract.pdf",
        sbisStatus: "PENDING",
        sbisDocumentId: null,
        signedPdfUrl: null,
        signedAt: null,
        createdAt,
      },
    ],
  } as unknown as Parameters<typeof serializeContract>[0]

  const serialized = serializeContract(contract)

  assert.equal(serialized.status, "active")
  assert.equal(serialized.documents[0]?.status, "DRAFT")
  assert.equal(serialized.documents[0]?.sbisStatus, "draft")
})
