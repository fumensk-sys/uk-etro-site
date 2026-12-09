import type { Building, Premise, User } from "@prisma/client"

type BuildingWithRelations = Building & {
  landlord?: Pick<User, "id" | "firstName" | "lastName" | "email"> | null
  premises?: Premise[]
}

function getBuildingImages(_buildingId: string): string[] {
  // Стоковые рендеры и кадры с водяным знаком 2ГИС / чужими брендами сняты с выдачи;
  // реальные фотографии корпусов загружаются через кабинет администратора.
  return []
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
