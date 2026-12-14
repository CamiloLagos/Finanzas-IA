# Configuración del proveedor de Azure
terraform {
  required_version = ">= 1.0"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 3.0"
    }
  }
}

provider "azurerm" {
  features {}
  subscription_id = "cd16a107-8e5c-44c3-b4a9-31ddf0f3fcb3"
  tenant_id       = "22b3e157-073a-4750-94d6-5590a9c15e8a"
}

# 1. Crear un Grupo de Recursos
resource "azurerm_resource_group" "rg" {
  name     = var.resource_group_name
  location = var.location
  tags     = var.tags
}

# 2. Crear la Azure Static Web App en el Plan Gratuito
resource "azurerm_static_web_app" "static_web_app" {
  name                = var.static_web_app_name
  resource_group_name = azurerm_resource_group.rg.name
  location            = var.location_static_web_app
  sku_tier            = "Free"
  sku_size            = "Free"

  # Variables de entorno de la API (carpeta api/, managed functions). Los secretos viven solo aquí,
  # nunca en el navegador.
  app_settings = {
    COSMOS_ENDPOINT           = azurerm_cosmosdb_account.cosmos_account.endpoint
    COSMOS_KEY                = azurerm_cosmosdb_account.cosmos_account.primary_key
    HOUSEHOLD_ID              = var.household_id
    ALLOWED_ROLE              = "familia"
    APP_TIMEZONE              = var.app_timezone
    TELEGRAM_BOT_TOKEN        = var.telegram_bot_token
    TELEGRAM_WEBHOOK_SECRET   = random_password.telegram_webhook_secret.result
    TELEGRAM_ALLOWED_CHAT_IDS = var.telegram_allowed_chat_ids
    GEMINI_API_KEY            = var.gemini_api_key
    WIDGET_TOKEN              = random_password.widget_token.result
  }

  tags = var.tags
}

# Secreto que Telegram envía en cada llamada al webhook (X-Telegram-Bot-Api-Secret-Token)
resource "random_password" "telegram_webhook_secret" {
  length  = 48
  special = false
}

# Token secreto para el widget de iPhone (GET /api/widget)
resource "random_password" "widget_token" {
  length  = 40
  special = false
}

# 3. Crear Cuenta de Azure Cosmos DB (Plan Gratis)
resource "azurerm_cosmosdb_account" "cosmos_account" {
  name                = "cosmos-finanzas-ia-${random_string.suffix.result}"
  location            = azurerm_resource_group.rg.location
  resource_group_name = azurerm_resource_group.rg.name
  offer_type          = "Standard"
  kind                = "GlobalDocumentDB" # SQL/NoSQL API

  # Activar la capa gratuita de Cosmos DB (una por suscripción)
  free_tier_enabled = true

  consistency_policy {
    consistency_level = "Session"
  }

  geo_location {
    location          = azurerm_resource_group.rg.location
    failover_priority = 0
  }

  # Sin regla CORS: el navegador ya no se conecta directo a Cosmos DB; solo la API (servidor).

  tags = var.tags
}

# 4. Crear Base de Datos SQL en Cosmos DB
resource "azurerm_cosmosdb_sql_database" "cosmos_db" {
  name                = "finanzas-db"
  resource_group_name = azurerm_resource_group.rg.name
  account_name        = azurerm_cosmosdb_account.cosmos_account.name
}

# 5. Crear Contenedor SQL en Cosmos DB
resource "azurerm_cosmosdb_sql_container" "cosmos_container" {
  name                = "financial-state"
  resource_group_name = azurerm_resource_group.rg.name
  account_name        = azurerm_cosmosdb_account.cosmos_account.name
  database_name       = azurerm_cosmosdb_sql_database.cosmos_db.name
  partition_key_path  = "/userId"

  # Para el plan gratuito, podemos configurar la indexación por defecto
  indexing_policy {
    indexing_mode = "consistent"

    # Índice por defecto que Azure creó; declararlo evita que Terraform lo elimine.
    included_path {
      path = "/*"
    }
  }
}

# Generar un sufijo aleatorio para asegurar la unicidad del nombre de Cosmos DB
resource "random_string" "suffix" {
  length  = 6
  special = false
  upper   = false
}
