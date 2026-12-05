"""Consumer contract: only the operations used outside this capability."""

from app.modules.conversations.service_window import (
    AD_REFERRAL_MISSING,
    SERVICE_WINDOW_CLOSED_ERROR,
    SERVICE_WINDOW_ERROR_CODE,
    THREAD_CONTROL_ERROR,
    other_app_in_control,
)

__all__ = ['AD_REFERRAL_MISSING', 'SERVICE_WINDOW_CLOSED_ERROR', 'SERVICE_WINDOW_ERROR_CODE', 'THREAD_CONTROL_ERROR', 'other_app_in_control']
