import client from "../../shared/http/client";
import type { ApiResponse } from '../../shared/http/contract'
import type { AccesoBase, CredencialesBase, DbPrivileges, RolesMatrix } from './types'
import type { AdminNegocio, AppUser, AsistenteNegocio, Paquete, PaqueteId, PaqueteNegocio, CallingReadiness, CallingSettings, CallingUpdate, BusinessDayHours, BusinessHours, BusinessTimezoneItem, CreateUserPayload, EmailOAuthProvider, EmailSettingsPayload, EmailSettingsStatus, EmailTestResult, GoogleCalendarItem, GoogleCalendarStatus, InvitationLink, MarcaGuardada, MetaConversionPage, MetaConversionsStatus, MetaConversionsUpdate, MetaEmbeddedSignupPayload, MetaPublicConfig, InstagramStatus, OnboardingStatus, OperadorActual, Organization, OrganizationList, PlatformEmailPayload, PlatformEmailStatus, PlatformSetting, ResumenNegocio, SellerOption, SettingItem, StarterPackResult, UpdateUserPayload, WhatsappCostsSummary, WhatsappStatus, KnowledgeTemplate, KnowledgeTemplateInput } from './types';

export async function fetchUsers(): Promise<AppUser[]> {
  const { data } = await client.get<ApiResponse<'/api/users', 'get'>>('/api/users')
  return data
}

export async function createUser(payload: CreateUserPayload): Promise<AppUser> {
  const { data } = await client.post<ApiResponse<'/api/users', 'post'>>('/api/users', payload)
  return data
}

export async function updateUser({ id, ...values }: UpdateUserPayload): Promise<AppUser> {
  const { data } = await client.patch<ApiResponse<'/api/users/{user_id}', 'patch'>>(`/api/users/${id}`, values)
  return data
}

export async function fetchSellers(): Promise<SellerOption[]> {
  return (await client.get<ApiResponse<'/api/chats/sellers', 'get'>>('/api/chats/sellers')).data
}

export async function sendPasswordReset(id: number) {
  await client.post<ApiResponse<'/api/users/{user_id}/send-password-reset', 'post'>>(`/api/users/${id}/send-password-reset`)
}

/** Quita el segundo factor de otra persona. `code` solo si quien lo hace tiene el suyo activo. */
export async function resetUserMfa({ id, currentPassword, code }: { id: number; currentPassword: string; code?: string }): Promise<{ notified: boolean }> {
  return (
      await client.post<ApiResponse<'/api/users/{user_id}/reset-mfa', 'post'>>(`/api/users/${id}/reset-mfa`, { current_password: currentPassword, code: code?.trim() || null })
    ).data
}

export async function resendInvitation(id: number): Promise<AppUser> {
  return (
      await client.post<ApiResponse<'/api/users/{user_id}/resend-invitation', 'post'>>(`/api/users/${id}/resend-invitation`)
    ).data
}

export async function createInvitationLink(id: number): Promise<InvitationLink> {
  return (
      await client.post<ApiResponse<'/api/users/{user_id}/invitation-link', 'post'>>(`/api/users/${id}/invitation-link`)
    ).data
}

export async function fetchStatus(): Promise<WhatsappStatus> {
  const { data } = await client.get<ApiResponse<'/api/whatsapp/status', 'get'>>('/api/whatsapp/status')
  return data
}

export async function fetchCallingReadiness(): Promise<CallingReadiness> {
  const { data } = await client.get<ApiResponse<'/api/whatsapp/calling-readiness', 'get'>>('/api/whatsapp/calling-readiness')
  return data
}

export async function fetchCallingSettings(): Promise<CallingSettings> {
  const { data } = await client.get<ApiResponse<'/api/whatsapp/calling', 'get'>>('/api/whatsapp/calling')
  return data
}

export async function saveCallingSettings(payload: CallingUpdate): Promise<CallingSettings> {
  const { data } = await client.put<ApiResponse<'/api/whatsapp/calling', 'put'>>('/api/whatsapp/calling', payload)
  return data
}

export async function fetchWhatsappCosts(month: string): Promise<WhatsappCostsSummary> {
  const { data } = await client.get<ApiResponse<'/api/whatsapp/costs', 'get'>>('/api/whatsapp/costs', { params: { month } })
  return data
}

export async function syncWhatsappCosts(month: string): Promise<WhatsappCostsSummary> {
  const { data } = await client.post<ApiResponse<'/api/whatsapp/costs/sync', 'post'>>('/api/whatsapp/costs/sync', null, { params: { month } })
  return data
}

export async function fetchMetaConversions(): Promise<MetaConversionsStatus> {
  const { data } = await client.get<ApiResponse<'/api/whatsapp/conversions', 'get'>>('/api/whatsapp/conversions')
  return data
}

export async function fetchMetaConversionEvents(page: number, pageSize: number): Promise<MetaConversionPage> {
  const { data } = await client.get<ApiResponse<'/api/whatsapp/conversions/events', 'get'>>(
    '/api/whatsapp/conversions/events', { params: { page, page_size: pageSize } },
  )
  return data
}

export async function saveMetaConversions(payload: MetaConversionsUpdate): Promise<MetaConversionsStatus> {
  const { data } = await client.put<ApiResponse<'/api/whatsapp/conversions', 'put'>>('/api/whatsapp/conversions', payload)
  return data
}

export async function fetchSettings(): Promise<SettingItem[]> {
  const { data } = await client.get<ApiResponse<'/api/settings', 'get'>>('/api/settings')
  return data
}

export async function saveSettings(values: Record<string, string>): Promise<SettingItem[]> {
  const { data } = await client.put<ApiResponse<'/api/settings', 'put'>>('/api/settings', { values })
  return data
}

export async function fetchMetaPublicConfig(): Promise<MetaPublicConfig> {
  const { data } = await client.get<ApiResponse<'/api/settings/meta/public-config', 'get'>>('/api/settings/meta/public-config')
  return data
}

export async function completeMetaEmbeddedSignup(payload: MetaEmbeddedSignupPayload): Promise<SettingItem[]> {
  const { data } = await client.post<ApiResponse<'/api/settings/meta/embedded-signup', 'post'>>('/api/settings/meta/embedded-signup', payload)
  return data
}

export async function fetchInstagramStatus(): Promise<InstagramStatus> {
  const { data } = await client.get<ApiResponse<'/api/settings/instagram', 'get'>>('/api/settings/instagram')
  return data
}

export async function connectInstagram(code: string): Promise<InstagramStatus> {
  const { data } = await client.post<ApiResponse<'/api/settings/instagram/connect', 'post'>>('/api/settings/instagram/connect', { code })
  return data
}

export async function disconnectInstagram(): Promise<InstagramStatus> {
  const { data } = await client.delete<ApiResponse<'/api/settings/instagram', 'delete'>>('/api/settings/instagram')
  return data
}

export async function fetchGoogleCalendarStatus(): Promise<GoogleCalendarStatus> {
  return (
      await client.get<ApiResponse<'/api/settings/google-calendar/status', 'get'>>('/api/settings/google-calendar/status')
    ).data
}

/** URL de consentimiento de Google; el navegador se va ahí y vuelve al CRM. */
export async function authorizeGoogleCalendar(returnOrigin: string): Promise<string> {
  return (
      await client.post<ApiResponse<'/api/settings/google-calendar/authorize', 'post'>>('/api/settings/google-calendar/authorize', { return_origin: returnOrigin })
    ).data.url
}

export async function fetchGoogleCalendars(): Promise<GoogleCalendarItem[]> {
  return (
      await client.get<ApiResponse<'/api/settings/google-calendar/calendars', 'get'>>('/api/settings/google-calendar/calendars')
    ).data
}

export async function selectGoogleCalendar(calendarId: string): Promise<GoogleCalendarStatus> {
  return (
      await client.put<ApiResponse<'/api/settings/google-calendar/calendar', 'put'>>('/api/settings/google-calendar/calendar', { calendar_id: calendarId })
    ).data
}

export async function disconnectGoogleCalendar(): Promise<GoogleCalendarStatus> {
  return (
      await client.post<ApiResponse<'/api/settings/google-calendar/disconnect', 'post'>>('/api/settings/google-calendar/disconnect')
    ).data
}

export async function fetchEmailSettings(): Promise<EmailSettingsStatus> {
  return (await client.get<ApiResponse<'/api/settings/email', 'get'>>('/api/settings/email')).data
}

export async function saveEmailSettings(payload: EmailSettingsPayload): Promise<EmailSettingsStatus> {
  return (await client.put<ApiResponse<'/api/settings/email', 'put'>>('/api/settings/email', payload)).data
}

export async function clearEmailSettings(): Promise<EmailSettingsStatus> {
  return (await client.delete<ApiResponse<'/api/settings/email', 'delete'>>('/api/settings/email')).data
}

/** URL de consentimiento del proveedor; el navegador se va ahí y vuelve al CRM. */
export async function connectEmail(provider: EmailOAuthProvider, returnOrigin: string): Promise<string> {
  return (
    await client.post<ApiResponse<'/api/settings/email/connect', 'post'>>('/api/settings/email/connect', {
      provider,
      return_origin: returnOrigin,
    })
  ).data.url
}

export async function disconnectEmail(): Promise<EmailSettingsStatus> {
  return (await client.post<ApiResponse<'/api/settings/email/disconnect', 'post'>>('/api/settings/email/disconnect')).data
}

export async function sendEmailTest(): Promise<EmailTestResult> {
  return (await client.post<ApiResponse<'/api/settings/email/test', 'post'>>('/api/settings/email/test')).data
}

export async function fetchBusinessTimezones(): Promise<BusinessTimezoneItem[]> {
  return (
      await client.get<ApiResponse<'/api/settings/timezones', 'get'>>('/api/settings/timezones')
    ).data
}

export async function fetchBusinessHours(): Promise<BusinessHours> {
  return (await client.get<ApiResponse<'/api/settings/business-hours', 'get'>>('/api/settings/business-hours')).data
}

export async function saveBusinessHours(days: BusinessDayHours[]): Promise<BusinessHours> {
  return (await client.put<ApiResponse<'/api/settings/business-hours', 'put'>>('/api/settings/business-hours', { days })).data
}

export async function loginOperator(email: string, password: string) {
  return (await client.post<ApiResponse<'/api/platform/auth/login', 'post'>>("/api/platform/auth/login", { email, password })).data
}

export async function createOrganization(name: string, hostname: string, adminEmail: string, adminPassword: string) {
  return (await client.post<ApiResponse<'/api/platform/organizations', 'post'>>("/api/platform/organizations", {
        name,
        hostname,
        admin_email: adminEmail || null,
        admin_password: adminPassword || null,
      })).data
}

export async function addOrganizationDomain(organizacion: Organization, hostname: string) {
  return (await client.post<ApiResponse<'/api/platform/organizations/{organization_id}/domains', 'post'>>(`/api/platform/organizations/${organizacion.id}/domains`, {
        hostname,
      })).data
}

export async function removeOrganizationDomain(organizacion: Organization, valor: string) {
  return (await client.delete<ApiResponse<'/api/platform/organizations/{organization_id}/domains/{hostname}', 'delete'>>(
        `/api/platform/organizations/${organizacion.id}/domains/${encodeURIComponent(valor)}`,
      )).data
}

export async function fetchOrganizationBranding(organizacion: Organization): Promise<MarcaGuardada> {
  return (await client.get<ApiResponse<'/api/platform/organizations/{organization_id}/branding', 'get'>>(`/api/platform/organizations/${organizacion.id}/branding`)).data
}

export async function saveOrganizationBranding(organizacion: Organization, nombre: string, color: string): Promise<MarcaGuardada> {
  return (await client.put<ApiResponse<'/api/platform/organizations/{organization_id}/branding', 'put'>>(`/api/platform/organizations/${organizacion.id}/branding`, {
          display_name: nombre,
          primary_color: color,
        })).data
}

export async function uploadOrganizationLogo(organizacion: Organization, archivo: File): Promise<MarcaGuardada> {
  return (await client.put<ApiResponse<'/api/platform/organizations/{organization_id}/branding/logo', 'put'>>(`/api/platform/organizations/${organizacion.id}/branding/logo`, {
          data_base64: await leerComoBase64(archivo),
        })).data
}

export async function removeOrganizationLogo(organizacion: Organization): Promise<MarcaGuardada> {
  return (await client.delete<ApiResponse<'/api/platform/organizations/{organization_id}/branding/logo', 'delete'>>(`/api/platform/organizations/${organizacion.id}/branding/logo`)).data
}

export async function fetchOrganizationOverview(organizacion: Organization): Promise<ResumenNegocio> {
  return (await client.get<ApiResponse<'/api/platform/organizations/{organization_id}/overview', 'get'>>(`/api/platform/organizations/${organizacion.id}/overview`)).data
}

export async function fetchOrganizationAi(organizacion: Organization): Promise<AsistenteNegocio> {
  return (await client.get<ApiResponse<'/api/platform/organizations/{organization_id}/ai', 'get'>>(`/api/platform/organizations/${organizacion.id}/ai`)).data
}

export async function fetchPlans(): Promise<Paquete[]> {
  return (await client.get<ApiResponse<'/api/platform/plans', 'get'>>('/api/platform/plans')).data
}

export async function fetchOrganizationPlan(organizacion: Organization): Promise<PaqueteNegocio> {
  return (await client.get<ApiResponse<'/api/platform/organizations/{organization_id}/plan', 'get'>>(`/api/platform/organizations/${organizacion.id}/plan`)).data
}

export async function saveOrganizationPlan(organizacion: Organization, plan: PaqueteId): Promise<PaqueteNegocio> {
  return (await client.put<ApiResponse<'/api/platform/organizations/{organization_id}/plan', 'put'>>(`/api/platform/organizations/${organizacion.id}/plan`, { plan })).data
}

export async function saveOrganizationAi(organizacion: Organization, habilitado: boolean, monthlyQuota: number | null): Promise<AsistenteNegocio> {
  return (await client.put<ApiResponse<'/api/platform/organizations/{organization_id}/ai', 'put'>>(`/api/platform/organizations/${organizacion.id}/ai`, {
          enabled: habilitado,
          monthly_quota: monthlyQuota,
        })).data
}

export async function setOrganizationStatus(organizacion: Organization, accion: "activate" | "suspend") {
  if (accion === "activate") {
    await client.post<ApiResponse<'/api/platform/organizations/{organization_id}/activate', 'post'>>(`/api/platform/organizations/${organizacion.id}/activate`)
    return
  }
  await client.post<ApiResponse<'/api/platform/organizations/{organization_id}/suspend', 'post'>>(`/api/platform/organizations/${organizacion.id}/suspend`)
}

export async function fetchPlatformSettings(): Promise<PlatformSetting[]> {
  return (await client.get<ApiResponse<'/api/platform/settings', 'get'>>("/api/platform/settings")).data
}

export async function savePlatformSettings(values: Record<string, string>): Promise<PlatformSetting[]> {
  return (await client.put<ApiResponse<'/api/platform/settings', 'put'>>("/api/platform/settings", { values })).data
}

export async function fetchPlatformEmail(): Promise<PlatformEmailStatus> {
  return (await client.get<ApiResponse<'/api/platform/email', 'get'>>('/api/platform/email')).data
}

export async function savePlatformEmail(payload: PlatformEmailPayload): Promise<PlatformEmailStatus> {
  return (await client.put<ApiResponse<'/api/platform/email', 'put'>>('/api/platform/email', payload)).data
}

export async function clearPlatformEmail(): Promise<PlatformEmailStatus> {
  return (await client.delete<ApiResponse<'/api/platform/email', 'delete'>>('/api/platform/email')).data
}

/** Manda una prueba al correo del operador con sesión, desde el remitente de la plataforma. */
export async function sendPlatformEmailTest(): Promise<EmailTestResult> {
  return (await client.post<ApiResponse<'/api/platform/email/test', 'post'>>('/api/platform/email/test')).data
}

export async function fetchOrganizations(): Promise<OrganizationList> {
  return (await client.get<ApiResponse<'/api/platform/organizations', 'get'>>(
        "/api/platform/organizations",
      )).data
}

export async function logoutOperator() {
  return (await client.post<ApiResponse<'/api/platform/auth/logout', 'post'>>("/api/platform/auth/logout")).data
}

export async function fetchOperator(): Promise<OperadorActual> {
  return (await client.get<ApiResponse<'/api/platform/auth/me', 'get'>>("/api/platform/auth/me")).data
}

function leerComoBase64(archivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result).split(",", 2)[1] ?? "");
    lector.onerror = () => reject(new Error("No se pudo leer el archivo."));
    lector.readAsDataURL(archivo);
  });
}

export async function fetchOnboarding(): Promise<OnboardingStatus> {
  return (await client.get<ApiResponse<'/api/onboarding', 'get'>>('/api/onboarding')).data
}

export async function dismissOnboarding(): Promise<OnboardingStatus> {
  return (await client.post<ApiResponse<'/api/onboarding/dismiss', 'post'>>('/api/onboarding/dismiss')).data
}

export async function restoreOnboarding(): Promise<OnboardingStatus> {
  return (await client.post<ApiResponse<'/api/onboarding/restore', 'post'>>('/api/onboarding/restore')).data
}

export async function applyStarterPack(organizationId: string): Promise<StarterPackResult> {
  return (
    await client.post<ApiResponse<'/api/platform/organizations/{organization_id}/starter-pack', 'post'>>(
      `/api/platform/organizations/${organizationId}/starter-pack`,
    )
  ).data
}

export async function fetchKnowledgeTemplates(): Promise<KnowledgeTemplate[]> {
  return (await client.get<ApiResponse<'/api/platform/knowledge-templates', 'get'>>('/api/platform/knowledge-templates')).data
}

export async function saveKnowledgeTemplate({ id, ...body }: { id: number | null } & KnowledgeTemplateInput): Promise<KnowledgeTemplate> {
  return id
    ? (await client.put<ApiResponse<'/api/platform/knowledge-templates/{template_id}', 'put'>>(`/api/platform/knowledge-templates/${id}`, body)).data
    : (await client.post<ApiResponse<'/api/platform/knowledge-templates', 'post'>>('/api/platform/knowledge-templates', body)).data
}

export async function fetchRoles(): Promise<RolesMatrix> {
  return (await client.get<ApiResponse<'/api/roles', 'get'>>('/api/roles')).data
}

export async function updateRolePermissions({ role, permissions }: { role: string; permissions: string[] }): Promise<RolesMatrix> {
  return (
    await client.put<ApiResponse<'/api/roles/{role}/permissions', 'put'>>(`/api/roles/${role}/permissions`, { permissions })
  ).data
}

export async function fetchDbPrivileges(): Promise<DbPrivileges> {
  return (await client.get<ApiResponse<'/api/roles/db-privileges', 'get'>>('/api/roles/db-privileges')).data
}

export async function fetchOrganizationDbAccess(organizacion: Organization): Promise<AccesoBase> {
  return (
    await client.get<ApiResponse<'/api/platform/organizations/{organization_id}/db-access', 'get'>>(`/api/platform/organizations/${organizacion.id}/db-access`)
  ).data
}

export async function resetOrganizationDbAccess(organizacion: Organization): Promise<CredencialesBase> {
  return (
    await client.post<ApiResponse<'/api/platform/organizations/{organization_id}/db-access/reset', 'post'>>(`/api/platform/organizations/${organizacion.id}/db-access/reset`)
  ).data
}

export async function fetchOrganizationAdmins(organizacion: Organization): Promise<AdminNegocio[]> {
  return (
    await client.get<ApiResponse<'/api/platform/organizations/{organization_id}/admins', 'get'>>(`/api/platform/organizations/${organizacion.id}/admins`)
  ).data
}

export async function resetOrganizationAdminMfa(organizacion: Organization, userId: number, currentPassword: string): Promise<{ notified: boolean }> {
  return (
    await client.post<ApiResponse<'/api/platform/organizations/{organization_id}/admins/{user_id}/reset-mfa', 'post'>>(`/api/platform/organizations/${organizacion.id}/admins/${userId}/reset-mfa`, { current_password: currentPassword })
  ).data
}
