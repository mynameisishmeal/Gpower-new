# Gpower CRM / POS

Modern multi-platform POS and CRM system for Gpower Frozen Foods, built with **Next.js 16 (App Router)**, **React 19**, **TypeScript**, **MongoDB/Mongoose**, and an **Electron** Windows desktop wrapper with LAN microserver & automated updates.

## Features

- **Unified Mixed Sales Terminal (`/sell/mixed`)** - Cartons and Kilos in one cart with barcode scanning
- **Multi-Payment & Split Payments** - Cash, Transfer, Card, and Customer Credit
- **Inventory & Barcode Management** - Cartons (`Stock`) & Kilos (`Product`) with shared EAN-13 barcode generation
- **Role & Granular Permissions** - Super Admin, Admin, and Worker with per-page feature flags
- **Thermal & Wired Receipt Printing** - Web Bluetooth ESC/POS and Windows raw spooler printing
- **Analytics & Sales History** - Flexible date/seller/product/customer/payment analytics and daily sales history
- **Desktop Auto-Updates & Multi-Server Failover** - Electron LAN server + configurable failover registry (`/settings/servers`)

## Quick Start

```bash
# Install dependencies
npm install

# Configure environment variables
cp .env.local.example .env.local

# Run web development server
npm run dev

# Or launch Electron desktop app in dev mode
npm run electron:dev
```

Visit `http://localhost:3000`.

## Environment Variables

```env
MONGODB_URI=mongodb://localhost:27017/mfvpos_local
NEXTAUTH_SECRET=replace-with-at-least-32-random-characters
NODE_ENV=development
```

> `SESSION_SECRET` is also supported as an override for `NEXTAUTH_SECRET`.

## Tech Stack

- Next.js 16 + React 19 + TypeScript
- Tailwind CSS 4 + Lucide Icons + Recharts
- MongoDB + Mongoose 8
- HS256 JWT Sessions (`jose`, cookie + Bearer token) + `bcryptjs`
- Electron 44 + `electron-updater`

## Project Structure

```text
Gpower-new/
├── app/              # Next.js App Router pages & API routes
├── components/       # Shared UI components (Navigation, Modals, Toasts, Updater)
├── electron/         # Electron main process, preload, embedded LAN server, updater
├── lib/              # Auth, DB, printing, receipt formatting, reversal & date utils
├── models/           # Mongoose schemas
├── scripts/          # DB index/cleanup utilities & release automation
└── types/            # Shared TypeScript interfaces
```

## User Roles

- **Super Admin (`sadmin`)** - Full access including system settings, server registry, and permissions
- **Admin (`admin`)** - Configurable management access to sales, stock, customers, and staff
- **Worker (`worker`)** - POS checkout and assigned operational views

## Key Pages

- `/dashboard` - Store overview & low stock alerts
- `/sell/mixed` - Unified Carton & Kilo POS checkout
- `/sales/history` - Daily & filtered sales history
- `/receipt/manage` - Receipt search & reversal
- `/stock` & `/products` - Carton stock & Kilo catalog management
- `/customers` - Customer directory & ledgers
- `/credits` & `/expenses` - Debt tracking & operational expenses
- `/analytics` - Revenue trends, top products, seller & customer performance
- `/users` & `/users/permissions` - Staff accounts & granular permissions
- `/printers` & `/settings/*` - Thermal printer setup, receipt layout, alerts & failover servers

## Database Maintenance

```bash
node scripts/buildIndexes.js
node scripts/removeDuplicateCustomers.js
```

## License

Proprietary - Gpower Frozen Foods
