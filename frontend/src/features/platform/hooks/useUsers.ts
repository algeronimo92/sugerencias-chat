import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createInvitationLink, createUser, fetchUsers, resendInvitation, resetUserMfa, fetchSellers, sendPasswordReset, updateUser } from '../api'
import { userKeys } from '../keys'

export function useSellers({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: userKeys.sellers,
    queryFn: fetchSellers,
    enabled,
    staleTime: 60_000,
  })
}

export function useUsers(enabled: boolean) {
  return useQuery({
    queryKey: userKeys.all,
    queryFn: fetchUsers,
    enabled,
  })
}

export function useCreateUser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createUser,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
  })
}

export function useUpdateUser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: updateUser,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
  })
}

export function useSendPasswordReset() {
  return useMutation({
    mutationFn: sendPasswordReset,
  })
}

export function useResendInvitation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: resendInvitation,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
  })
}

export function useCreateInvitationLink() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createInvitationLink,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
  })
}

export function useResetUserMfa() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: resetUserMfa,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
  })
}
