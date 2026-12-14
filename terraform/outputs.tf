output "static_web_app_url" {
  value       = azurerm_static_web_app.static_web_app.default_host_name
  description = "La URL generada por Azure para acceder a la aplicación web"
}

output "static_web_app_api_key" {
  value       = azurerm_static_web_app.static_web_app.api_key
  description = "El token de despliegue necesario para subir el build desde GitHub Actions o Azure Pipelines"
  sensitive   = true
}

output "cosmosdb_endpoint" {
  value       = azurerm_cosmosdb_account.cosmos_account.endpoint
  description = "El Endpoint de conexión de tu base de datos Azure Cosmos DB"
}

output "cosmosdb_primary_key" {
  value       = azurerm_cosmosdb_account.cosmos_account.primary_key
  description = "La Clave Principal de tu base de datos Azure Cosmos DB"
  sensitive   = true
}

output "telegram_webhook_secret" {
  value       = random_password.telegram_webhook_secret.result
  description = "Secreto del webhook de Telegram (lo usa scripts/telegram-webhook.mjs)"
  sensitive   = true
}

output "widget_token" {
  value       = random_password.widget_token.result
  description = "Token secreto para autenticar el widget de iPhone en /api/widget"
  sensitive   = true
}
