export type AdminOverview = {
  newRequests: number
  inProgress: number
  overdue: number
  slaPercent: number
  documents: number
  freePremises: number
  occupiedPremises: number
  averageRating: number
}

export function buildAdminOverview(input: {
  newRequests: number
  inProgress: number
  overdue: number
  closedOnTime: number
  closed: number
  documents: number
  freePremises: number
  occupiedPremises: number
  averageRating: number | null
}): AdminOverview {
  return {
    newRequests: input.newRequests,
    inProgress: input.inProgress,
    overdue: input.overdue,
    slaPercent: input.closed === 0 ? 0 : Math.round((input.closedOnTime / input.closed) * 100),
    documents: input.documents,
    freePremises: input.freePremises,
    occupiedPremises: input.occupiedPremises,
    averageRating: input.averageRating ?? 0,
  }
}
