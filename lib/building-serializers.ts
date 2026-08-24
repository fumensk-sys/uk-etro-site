import type { Building, Premise, User } from "@prisma/client"

type BuildingWithRelations = Building & {
  landlord?: Pick<User, "id" | "firstName" | "lastName" | "email"> | null
  premises?: Premise[]
}

const buildingImageSets = [
  [
    "/properties/real/hq-1.webp",
    "/properties/real/hq-2.webp",
    "/properties/property-1/1.webp",
  ],
  [
    "/properties/real/k41-1.webp",
    "/properties/property-1/1.webp",
    "/properties/property-1/3.webp",
  ],
  [
    "/properties/real/saturn-1.webp",
    "/properties/real/saturn-2.webp",
    "/properties/property-1/1.webp",
  ],
]

function getBuildingImages(buildingId: string) {
  const hash = Array.from(buildingId).reduce((sum, character) => sum + character.charCodeAt(0), 0)
  return buildingImageSets[hash % buildingImageSets.length]
}

export function serializePremise(premise: Premise) {
  return {
    id: premise.id,
    buildingId: premise.buildingId,
    number: premise.number,
    title: premise.title,
    floor: premise.floor,
    area: premise.area,
    status: premise.status.toLowerCase(),
    monthlyRent: premise.monthlyRent,
    description: premise.description,
    isArchived: premise.isArchived,
  }
}

export function serializeBuilding(building: BuildingWithRelations) {
  return {
    id: building.id,
    name: building.name,
    address: building.address,
    totalArea: building.totalArea,
    floors: building.floors,
    landlordId: building.landlordId,
    landlord: building.landlord
      ? {
          id: building.landlord.id,
          firstName: building.landlord.firstName,
          lastName: building.landlord.lastName,
          email: building.landlord.email,
    }
      : null,
    type: "mixed",
    description: "",
    images: getBuildingImages(building.id),
    premises: building.premises?.map(serializePremise) ?? [],
  }
}
