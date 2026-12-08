// Property types
export interface Property {
  id: string
  title: string
  address: string
  area: number
  floor: number
  price: number
  /** 'soon' — «Скоро освободится» (ТЗ 3.7), дата в availableFrom. */
  status: 'free' | 'soon' | 'occupied' | 'maintenance'
  /** YYYY-MM-DD: с какой даты помещение освободится; только для 'soon'. */
  availableFrom?: string | null
  description: string
  images: string[]
  features: string[]
  buildingId: string
  /** Название корпуса для схемы территории и карточки объекта. */
  buildingName?: string
  /** Адрес корпуса без номера помещения. */
  buildingAddress?: string
  /** Номер помещения внутри корпуса. */
  premiseNumber?: string
  /** Этажность корпуса. */
  buildingFloors?: number
}

export interface Building {
  id: string
  name: string
  address: string
  totalArea: number
  floors: number
  description: string
  landlordId: string
  images: string[]
}

// User types
export type UserRole = 'guest' | 'tenant' | 'landlord' | 'employee' | 'admin' | 'dept_head' | 'contract_officer'

export interface User {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  role: UserRole
  companyName?: string
  inn?: string
  isActive: boolean
  createdAt: string
}

// Contract types
export type ContractStatus = 'active' | 'expired' | 'terminated' | 'pending'
export type DocumentStatus = 'draft' | 'sent' | 'pending_signature' | 'signed' | 'rejected' | 'error'

export interface Contract {
  id: string
  contractNumber: string
  propertyId: string
  tenantId: string
  startDate: string
  endDate: string
  monthlyRent: number
  status: ContractStatus
  createdAt: string
}

export interface Document {
  id: string
  contractId: string
  type: 'contract' | 'addendum' | 'act' | 'invoice'
  title: string
  fileUrl: string
  status: DocumentStatus
  version: number
  createdAt: string
}

// Request (CRM) types
export type RequestStatus = 'new' | 'assigned' | 'in_progress' | 'done' | 'clarification' | 'rejected' | 'cancelled'
export type RequestPriority = 'high' | 'medium' | 'low'

export interface Request {
  id: string
  propertyId: string
  authorId: string
  assignedToId?: string
  category: string
  priority: RequestPriority
  subject: string
  description: string
  status: RequestStatus
  slaDeadline: string
  createdAt: string
  updatedAt: string
  completedAt?: string | null
  rating?: number | null
  ratingComment?: string | null
  ratedAt?: string | null
}

export interface RequestComment {
  id: string
  requestId: string
  userId: string
  userName: string
  comment: string
  createdAt: string
}

export interface RequestAttachment {
  id: string
  requestId: string
  fileUrl: string
  fileName: string
  uploadedAt: string
}

// Notification types
export type NotificationType = 'email' | 'sms' | 'in_app'

export interface Notification {
  id: string
  userId: string
  type: NotificationType
  title: string
  body: string
  isRead: boolean
  createdAt: string
}

// Dashboard stats
export interface TenantStats {
  activeContracts: number
  openRequests: number
  overdueRequests: number
  pendingDocuments: number
}

export interface LandlordStats {
  totalProperties: number
  occupancyRate: number
  totalRevenue: number
  pendingRequests: number
}

export interface AdminStats {
  totalUsers: number
  totalProperties: number
  totalContracts: number
  totalRequests: number
  openRequests: number
  overdueRequests: number
}
