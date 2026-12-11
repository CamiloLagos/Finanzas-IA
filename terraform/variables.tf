variable "resource_group_name" {
  type        = string
  description = "Nombre del Grupo de Recursos en Azure"
  default     = "rg-finanzas-ia"
}

variable "location" {
  type        = string
  description = "Región de Azure para el Grupo de Recursos"
  default     = "eastus2"
}

variable "location_static_web_app" {
  type        = string
  description = "Región específica para Azure Static Web Apps (ej: eastus2, centralus, westeurope, eastasia)"
  default     = "eastus2"
}

variable "static_web_app_name" {
  type        = string
  description = "Nombre de la Azure Static Web App"
  default     = "aswa-finanzas-ia"
}

variable "tags" {
  type        = map(string)
  description = "Etiquetas (Tags) para asociar a los recursos creados"
  default = {
    Environment = "Production"
    Project     = "FinAI"
    ManagedBy   = "Terraform"
  }
}

variable "household_id" {
  type        = string
  description = "ID del documento del hogar en Cosmos DB"
  default     = "hogar-lagos"
}

variable "app_timezone" {
  type        = string
  description = "Zona horaria del hogar para fechar movimientos registrados por la API"
  default     = "America/Bogota"
}

variable "telegram_bot_token" {
  type        = string
  description = "Token del bot de Telegram (@BotFather)"
  default     = ""
  sensitive   = true
}

variable "telegram_allowed_chat_ids" {
  type        = string
  description = "IDs de chat de Telegram autorizados, separados por coma"
  default     = ""
}

variable "gemini_api_key" {
  type        = string
  description = "Clave de Gemini para interpretar mensajes (opcional: sin ella se usa el parser local)"
  default     = ""
  sensitive   = true
}
