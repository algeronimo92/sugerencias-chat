import { AlertTriangle, BadgeCheck } from 'lucide-react'
import type { useTemplateCapabilities } from '../../templates/public/useTemplates'
import { interactiveParts, type TemplateSendView } from './templateSendView'

interface Props {
  view: TemplateSendView;
  capabilities: ReturnType<typeof useTemplateCapabilities>['data'];
  isLoadingCapabilities: boolean;
  unresolvedVariables: string[];
}

/** Conexión con Meta, resumen del interactivo y variables sin resolver. */
export function TemplateSendNotices({ view, capabilities, isLoadingCapabilities, unresolvedVariables }: Props) {
  const { template, isOfficial, isInteractive, interactiveConfig } = view
  const { title: interactiveTitle, buttons: interactiveButtons, sections: interactiveSections } =
    interactiveParts(interactiveConfig)
  return (
    <>
    {isOfficial && (
      <div
        className={`flex gap-2 rounded-xl border px-3 py-2.5 text-xs ${capabilities?.official_sending_supported ? "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-300" : "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"}`}
      >
        {capabilities?.official_sending_supported ? (
          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" />
        ) : (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        )}
        <div>
          <p className="font-semibold">
            {isLoadingCapabilities
              ? "Comprobando conexión..."
              : capabilities?.official_sending_supported
                ? "Conexión Meta disponible"
                : "La conexión actual no permite plantillas oficiales"}
          </p>
          {!isLoadingCapabilities && (
            <p className="mt-0.5">
              {capabilities?.official_sending_supported
                ? `${template.official_name} · ${template.official_language} · ${template.official_status}`
                : capabilities?.reason}
            </p>
          )}
        </div>
      </div>
    )}

    {isInteractive && (
      <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2.5 text-xs text-green-800 dark:border-green-900 dark:bg-green-950/30 dark:text-green-300">
        {interactiveTitle && <p className="font-semibold">{interactiveTitle}</p>}
        <p className="mt-1">
          {template.interactive_type === "button"
            ? `${interactiveButtons.length} botones configurados`
            : `${interactiveSections.reduce((total, section) => total + section.rows.length, 0)} opciones en ${interactiveSections.length} secciones`}
          .
        </p>
      </div>
    )}

    {unresolvedVariables.length > 0 && (
      <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-semibold">Hay variables sin resolver</p>
          <p className="mt-0.5">
            Reemplaza{" "}
            {unresolvedVariables
              .map((variable) => `{{${variable}}}`)
              .join(", ")}{" "}
            antes de enviar.
          </p>
        </div>
      </div>
    )}
    </>
  );
}
