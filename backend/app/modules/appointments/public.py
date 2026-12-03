"""Contrato de appointments para otros módulos."""

from app.modules.appointments.application.reminders import send_due_reminders
from app.modules.appointments.domain.events import (
    AppointmentCalendarChanged,
    AppointmentCalendarEventMissing,
    AppointmentCreated,
    AppointmentRemindersBlocked,
)

__all__ = ["AppointmentCalendarChanged", "AppointmentCalendarEventMissing", "AppointmentCreated", "AppointmentRemindersBlocked", "send_due_reminders"]
