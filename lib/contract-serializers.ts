import type {
  Building,
  Contract as PrismaContract,
  ContractStatus,
  Document as PrismaDocument,
  DocumentType,
  Premise,
  SbisStatus,
  User,
} from "@prisma/client"

type ContractWithRelations = PrismaContract & {
  premise: Premise & {
    building: Pick<Building, "id" | "name" | "address">
  }
  tenant: Pick<User, "id" | "firstName" | "lastName" | "email" | "role">
  documents?: PrismaDocument[]
}

function toUiDocumentType(type: DocumentType) {
  if (type === "ADD_AGREEMENT") return "addendum"
  return type.toLowerCase()
}

function toUiDocumentStatus(status: SbisStatus) {
  if (status === "PENDING") return "draft"
  if (status === "ERROR") return "error"
  return status.toLowerCase()
}

function toApiDocumentStatus(status: SbisStatus) {
  if (status === "PENDING") return "DRAFT"
  return status
}

function toUiContractStatus(
  status: ContractStatus,
  documents: PrismaDocument[] = []
) {
  if (
    status === "ACTIVE" &&
    documents.some((document) => document.sbisStatus === "PENDING")
  ) {
    return "pending"
  }

  return status.toLowerCase()
}

function getUserName(user: Pick<User, "firstName" | "lastName">) {
  return `${user.firstName} ${user.lastName}`.trim()
}

export function serializeDocument(document: PrismaDocument) {
  return {
    id: document.id,
    contractId: document.contractId,
    type: toUiDocumentType(document.type),
    title: document.title,
    fileUrl: document.fileUrl,
    status: toApiDocumentStatus(document.sbisStatus),
    sbisStatus: toUiDocumentStatus(document.sbisStatus),
    version: 1,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.createdAt.toISOString(),
    signedAt:
      document.sbisStatus === "SIGNED" ? document.createdAt.toISOString() : undefined,
  }
}

export function serializeContract(contract: ContractWithRelations) {
  const documents = contract.documents ?? []

  return {
    id: contract.id,
    contractNumber: contract.contractNumber,
    number: contract.contractNumber,
    premiseId: contract.premiseId,
    tenantId: contract.tenantId,
    startDate: contract.startDate.toISOString(),
    endDate: contract.endDate.toISOString(),
    monthlyRent: contract.monthlyRent,
    status: toUiContractStatus(contract.status, documents),
    contractStatus: contract.status,
    createdAt: contract.startDate.toISOString(),
    tenant: {
      id: contract.tenant.id,
      firstName: contract.tenant.firstName,
      lastName: contract.tenant.lastName,
      email: contract.tenant.email,
      role: contract.tenant.role,
      name: getUserName(contract.tenant),
    },
    premise: {
      id: contract.premise.id,
      number: contract.premise.number,
      floor: contract.premise.floor,
      area: contract.premise.area,
      monthlyRent: contract.premise.monthlyRent,
      title: `${contract.premise.building.name}, помещение ${contract.premise.number}`,
      address: contract.premise.building.address,
      building: {
        id: contract.premise.building.id,
        name: contract.premise.building.name,
        address: contract.premise.building.address,
      },
    },
    documents: documents.map(serializeDocument),
  }
}
