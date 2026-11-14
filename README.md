# SUPPLYMIND

SUPPLYMIND is a JavaScript supply-chain platform with separate Manufacturer, Wholesale, and Retailer business workspaces.

## Account access and workspaces

The first implementation establishes account registration, sign-in, organization records, role-based routing, and the visual shells for the three workspaces. No sample orders, stock, or businesses are inserted.

Each registration selects one business type and creates a workspace for that business. The first account becomes that workspace's owner. A single email can register one account and business type. Owners can invite teammates into their existing workspace using a single-use link, assign the available role for that business type, review current and pending access, change a teammate's role, and revoke an unused invitation. Invitation links expire after seven days and are shared manually; email delivery is not configured.

Use a password created for SUPPLYMIND. Do not enter the password for your Gmail or other email provider.

## Technology

- Frontend: React and JavaScript
- Backend: Node.js, Express, and JavaScript
- Database: PostgreSQL

## Local setup

1. Install Node.js 22 or later and PostgreSQL.
2. Start your PostgreSQL service. This project is configured for port 5433 to avoid the earlier port conflict. If your PostgreSQL service uses another port, update the database URL below.
3. Install the project dependencies:

       npm install
       npm --prefix backend install
       npm --prefix frontend install

4. Run the local database setup:

       npm run db:setup

   The script asks for your PostgreSQL administrator username and password, then creates a new app role and a fresh supplymind_app database. It generates backend/.env locally and does not print the generated secrets. It refuses to overwrite an existing backend/.env or an existing app database/role. It does not modify an older SUPPLYMIND database.

5. Apply pending database migrations:

       npm run db:migrate

6. Start the frontend and backend:

       npm run dev

The website is available at http://localhost:5173; the API is available at http://localhost:4000.

## Current scope

- Sign-up with a selected business type: Manufacturer, Wholesale, or Retailer.
- One account belongs to one organization and one business type.
- The account type is saved in PostgreSQL and determines the workspace opened after sign-in.
- Passwords are hashed; the browser session uses an HTTP-only cookie.
- The first user in a newly registered workspace is its owner.
- Owners can invite people into their existing workspace. Invitations create a separate user account and membership after the invitee sets a password.
- Manufacturer roles: operations manager, inventory staff, and dispatch staff.
- Wholesale roles: operations manager, procurement staff, warehouse staff, and retail order staff.
- Retailer roles: buyer and retail staff.
- Team roles are organization-scoped. Owners manage invitations and access; the backend checks permissions, and important access changes are recorded in the audit history.
- Manufacturer users can manage brands, products, stock movements, supplier connections, and wholesale purchase-order responses.
- Accepted purchase-order quantities are reserved. Preparing a shipment keeps them reserved; dispatch reduces both manufacturer on-hand stock and the reservation in one database transaction.
- Manufacturer and Wholesale users can follow shipment status and its event timeline. Wholesale users record actual receipt quantities; confirmed quantities are added to organization-scoped Wholesale inventory.
- Shipment updates are entered manually. Carrier GPS and live external tracking integrations are not configured.
- Wholesale users can create real warehouse records, view stock by location, move pooled stock into a warehouse, and review recent receipt and transfer movements. Existing pooled stock remains unassigned until a team member places it in a warehouse.
- Wholesale users can invite a Retailer business through a one-time link. Connected retailers can browse available products, place orders, and follow shipment updates.
- Wholesale users review retailer requests and choose accepted quantities from a warehouse. Acceptance reserves stock; dispatch reduces both warehouse and Wholesale on-hand balances. Retailers can confirm delivery receipt.
- Connected workspaces receive live order and shipment updates through authenticated server-sent events. Open order, shipment, inventory, and relevant catalog screens refresh from the API after committed changes.
- Dashboards and empty states do not contain fabricated business records.

## Database migrations

SQL migrations live in backend/migrations. The migration runner records applied migration names in schema_migrations and applies each migration once.
