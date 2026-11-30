export interface PaperlessAccess {
  user: {
    id: number
    is_superuser: boolean
  }
  permissions: string[]
}
