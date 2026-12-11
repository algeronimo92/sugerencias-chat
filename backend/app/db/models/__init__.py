"""Registro ORM único: carga modelos de control y tenant para Alembic."""

from app.db.base import Base
from app.db.models.control import Organization, OrganizationBranding, OrganizationDomain, WhatsAppConnection, InstagramConnection, TenantSchemaVersion, PlatformSetting, PlatformUser, PlatformSession, WebhookInbox, KnowledgeTemplate
from app.db.models.ai import AIJob, KnowledgeDocument, KnowledgeDocumentService, AIProfile, KnowledgeChunk
from app.db.models.leads import Lead, WhatsAppIdentity, WhatsappAdConversion, MetaConversionEvent, LeadStage, LeadTagAssignment, LeadActivity, LeadNote, LeadNoteMention, LeadAssignmentTurn
from app.db.models.conversations import WspMessage, WhatsAppMessageEvent, WhatsAppEntryPointWindow, WhatsAppThreadControl, MessageOutbox, ScheduledMessage
from app.db.models.platform import WhatsAppPricingDaily
from app.db.models.settings import AppSetting
from app.db.models.auth import User, AuthLoginThrottle, AdminTotp, AdminTotpRecoveryCode, AuthActionToken, EmailNotificationLog, TrustedDevice, AuthSession
from app.db.models.catalogs import LeadTag, LeadService, ServicePackage, TemplateCategory, CustomFieldDefinition, MessageTemplate, TemplateUserState, TemplateAttachment
from app.db.models.notifications import UserNotification, PushSubscription
from app.db.models.reports import IssueReport, IssueReportAttachment, IssueReportComment, IssueReportEvent
from app.db.models.appointments import Appointment
from app.db.models.tasks import LeadTask
from app.db.models.contacts import Contact, ContactImportBatch, ContactImportRow, WhatsAppAppSync, WhatsAppHistoryChunk, ContactSettings
from app.db.models.media import MediaAsset
from app.db.models.automations import AutomationRule, AutomationFlowVersion, AutomationRoundRobinState, AutomationExecution, AutomationExecutionMessage

__all__ = [
    'Base',
    'Organization',
    'OrganizationBranding',
    'OrganizationDomain',
    'WhatsAppConnection',
    'InstagramConnection',
    'TenantSchemaVersion',
    'PlatformSetting',
    'PlatformUser',
    'PlatformSession',
    'WebhookInbox',
    'KnowledgeTemplate',
    'AIJob',
    'KnowledgeDocument',
    'KnowledgeDocumentService',
    'AIProfile',
    'KnowledgeChunk',
    'Lead',
    'WhatsAppIdentity',
    'WhatsappAdConversion',
    'MetaConversionEvent',
    'WspMessage',
    'WhatsAppMessageEvent',
    'WhatsAppEntryPointWindow',
    'WhatsAppThreadControl',
    'WhatsAppPricingDaily',
    'MessageOutbox',
    'ScheduledMessage',
    'AppSetting',
    'User',
    'AuthLoginThrottle',
    'AdminTotp',
    'AdminTotpRecoveryCode',
    'AuthActionToken',
    'EmailNotificationLog',
    'TrustedDevice',
    'AuthSession',
    'LeadStage',
    'LeadTag',
    'LeadService',
    'ServicePackage',
    'TemplateCategory',
    'LeadTagAssignment',
    'LeadActivity',
    'LeadNote',
    'LeadNoteMention',
    'LeadAssignmentTurn',
    'UserNotification',
    'PushSubscription',
    'IssueReport',
    'IssueReportAttachment',
    'IssueReportComment',
    'IssueReportEvent',
    'CustomFieldDefinition',
    'Appointment',
    'LeadTask',
    'Contact',
    'ContactImportBatch',
    'ContactImportRow',
    'WhatsAppAppSync',
    'WhatsAppHistoryChunk',
    'ContactSettings',
    'MessageTemplate',
    'TemplateUserState',
    'MediaAsset',
    'TemplateAttachment',
    'AutomationRule',
    'AutomationFlowVersion',
    'AutomationRoundRobinState',
    'AutomationExecution',
    'AutomationExecutionMessage',
]
