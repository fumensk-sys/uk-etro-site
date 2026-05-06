import type { Building, Premise, User } from "@prisma/client"

type BuildingWithRelations = Building & {
  landlord?: Pick<User, "id" | "firstName" | "lastName" | "email">
  premises?: Premise[]
}

const buildingImageSets = [
  [
    "/properties/property-1/1.png",
    "/properties/property-1/2.png",
    "/properties/property-1/3.png",
  ],
  [
    "/properties/property-2/1.png",
    "/properties/property-2/2.png",
    "/properties/property-2/3.png",
  ],
  [
    "/properties/property-3/1.png",
    "/properties/property-3/2.png",
    "/properties/property-3/3.png",
  ],
  [
    "/properties/property-4/1.png",
    "/properties/property-4/2.png",
    "/properties/property-4/3.png",
  ],
  [
    "/properties/property-5/1.png",
    "/properties/property-5/2.png",
    "/properties/property-5/3.png",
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
    floor: premise.floor,
    area: premise.area,
    status: premise.status.toLowerCase(),
    monthlyRent: premise.monthlyRent,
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
