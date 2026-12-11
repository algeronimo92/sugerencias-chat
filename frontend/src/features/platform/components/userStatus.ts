import type { AppUser } from '../types'

/** Los tres estados reales de una cuenta. `is_active` solo no alcanza: una
 *  invitación que nadie aceptó y una persona desactivada comparten `false`. */
export type UserStatus = 'pending' | 'active' | 'inactive'
export const statusOf = (u: AppUser): UserStatus => (u.invitation_pending ? 'pending' : u.is_active ? 'active' : 'inactive')
