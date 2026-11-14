# SUPPLYMIND Product Blueprint

Status: approved blueprint. Phases 1–10 are implemented. Manufacturer catalog and stock, business connections, purchase orders, warehouse inventory, retailer ordering and fulfillment, shipment tracking, role-specific overviews, and live workspace updates are in place.

### Implemented in Phase 3

- Manufacturer organizations can create and rename brands, add and edit products, and archive or restore products.
- Product records include SKU, pack size, stock unit, optional barcode, and description. Products begin with zero stock; no sample records are inserted.
- Authorized manufacturer users can record stock increases and decreases with a required reason. Stock movements and audit entries are saved with the balance update in one database transaction, and stock cannot go below zero.
- Manufacturer catalog and stock endpoints are scoped to the signed-in manufacturer's organization. Wholesale catalog access is limited to explicitly connected supplier organizations.

### Implemented in Phase 4

- A Manufacturer owner or manager can generate a one-time, seven-day supplier connection link and revoke a pending link.
- A Wholesale owner or manager can accept the link. Connection records are stored for both organizations and audited.
- Only connected Wholesale organizations can browse the Manufacturer's active product names, brands, SKUs, pack sizes, stock units, and current on-hand quantities. Internal stock movement history remains private.
- Wholesale owners, managers, or procurement staff can submit purchase orders from a connected supplier catalog. Orders and product detail snapshots are stored in PostgreSQL and appear in the Manufacturer's incoming purchase orders page.
- Submitting an order does not reserve or decrease manufacturer stock. Manufacturer accept/partial/reject decisions, reservations, and dispatch are not implemented in this phase.

### Implemented in Phase 5

- Manufacturer owners and managers can accept each requested line in full or in part, or reject the whole order. A reason is required when any requested quantity is reduced or rejected.
- Accepted quantities are reserved atomically with the order response. The order becomes Accepted, Partially accepted, or Rejected; Wholesale sees the response and accepted quantities.
- Manufacturer inventory now shows on-hand, reserved, and available quantities. Wholesale catalog availability subtracts reservations, and stock adjustments cannot reduce on-hand below reserved stock.
- Reserved quantities remain on hand until dispatch.

### Implemented in Phase 6

- Manufacturer users can prepare one or more shipments from the accepted quantities on a purchase order, with transporter, tracking reference, estimated delivery date, and a note.
- A purchase-order quantity cannot be prepared twice across shipments. Shipment preparation does not change inventory.
- Dispatch is transactional: shipped quantities are deducted from manufacturer on-hand stock and the same reservation is released. Each dispatch is recorded in Manufacturer stock history.
- Manufacturer and Wholesale workspaces can view their own side of shipment records and the shared status timeline. Manufacturer users record Dispatched, In transit, and Delivered updates with optional checkpoint location and notes.
- Wholesale owner, manager, or warehouse users can record full or partial receipt by product. Phase 7 requires selecting a real warehouse; remaining quantities can be received later.
- Tracking updates are manual. Carrier GPS feeds are not configured.

### Implemented in Phase 7

- Wholesale users can create real warehouse records with address details and optional capacity measured as a counted quantity of stock units.
- Shipment receipt requires an active warehouse. Confirmed quantities update both the Wholesale inventory total and the selected warehouse balance in one transaction.
- Existing Wholesale stock remains in the unassigned pool. Authorized users can move quantities from that pool or another warehouse into a selected warehouse without changing the total Wholesale stock.
- Warehouse capacity is checked for receipts and transfers. Stock transfers and receipts are saved in a movement ledger and shown in the latest movement history.
- Inventory can be filtered by location. No default warehouse or fictional location is created.

### Implemented in Phase 8

- Wholesale owners, managers, and sales staff can create one-time, seven-day retailer invitation links. Retailer owners or buyers accept links from their own signed-in account; active connections are organization-scoped.
- Connected retailers can browse products with available warehouse stock, submit orders with a delivery address, and review order history and responses.
- Wholesale users review requests, accept full or partial quantities from one active warehouse, or reject the order. Accepted quantities are reserved in that warehouse; submission itself does not reserve stock.
- Wholesale users prepare and dispatch the accepted order. Dispatch reduces the warehouse balance, reserved balance, and Wholesale inventory total in one transaction.
- Wholesale records carrier and tracking details, updates shipment status, and shares the delivery timeline with the retailer. Retailers can confirm receipt after delivery is marked.
- Order, reservation, dispatch, shipment, and receipt actions are audited. No retailer connections, orders, or shipments are preloaded.

### Implemented in Phase 9

- Each business type has an overview built from its own PostgreSQL data, with role-appropriate metrics, items needing attention, and recent order or shipment activity.
- Overview links open the related order or shipment record in the correct workspace section.

### Implemented in Phase 10

- PostgreSQL publishes lightweight workspace-change notifications after audited order, shipment, receipt, inventory, and connection actions commit.
- The backend streams those notifications over authenticated Server-Sent Events. Each stream is scoped to the signed-in user's organization and permission set; the event contains no business record details.
- Connected workspaces receive order and shipment updates. Relevant manufacturer stock and wholesale inventory changes also refresh connected business catalogs.
- Open overview, order, shipment, inventory, warehouse, and retailer catalog pages refresh from their existing organization-scoped APIs when an update arrives.
- The workspace header shows whether live updates are connected or reconnecting. Streams periodically reconnect to re-check the signed-in session.
- The live event flow uses PostgreSQL LISTEN/NOTIFY and Server-Sent Events. No carrier feed or external messaging service is configured.

## 1. Product understanding

SUPPLYMIND is an enterprise-grade, role-based supply-chain platform. The project team can operate the manufacturer, wholesale, and retailer workspaces from its own side. A separate connected business can also sign in to its own workspace to accept a connection or participate in its side of an order.

The platform will store the real business, product, inventory, order, warehouse, and shipment records entered or imported by the team. It will not be preloaded with fictional sample transactions. Entering a company or brand name does not connect the platform to that company; live data exchange would require a separate, authorized integration.

The manufacturer, wholesaler, and retailer are separate organizations and separate workspaces. SUPPLYMIND must preserve those boundaries while exposing the order and shipment information needed by the two parties in each transaction.

## 2. Account and sign-up model

### First page

The website opens to a clean welcome page with two primary actions:

- Sign in
- Create account

### Sign-up

1. The person enters their name, email, password, and business details.
2. They choose exactly one account type: Manufacturer, Wholesale, or Retailer.
3. The first person registering a business workspace receives its owner/admin permissions.
4. Sign-in looks up the account and its saved business type, then opens the matching workspace. Users do not pick a different role on every login.

One email creates one account for one business type in the initial model. If a person needs to work in another business type, they use a separate account. The app will not have a global Platform Owner account that runs all three sides.

### Group members

The group needs to be able to work in each workspace. Proposed approach: the first account for a workspace can invite additional group members to that same organization. Each member has their own email/password and a job role with permissions inside that business.

This invitation flow is a proposal to review. It lets several people work in a workspace without each person accidentally creating a duplicate business.

### Business type and job role are different

- **Business type** identifies the workspace: Manufacturer, Wholesale, or Retailer.
- **Job role** determines what a user can do inside that workspace: owner/admin, purchasing, inventory, warehouse, dispatch, sales/order handling, or retailer buyer.

## 3. Workspaces and responsibilities

### Manufacturer workspace

Main navigation:

- Overview
- Products and brands
- Stock
- Purchase orders
- Shipments
- Team and access

Responsibilities:

- Maintain the company profile, brands, product catalog, and SKU details.
- Record on-hand stock and stock changes.
- Review purchase orders received from wholesale.
- Accept, partially accept, or reject requested quantities based on stock availability.
- Prepare accepted quantities for dispatch.
- Record transporter, tracking reference, dispatch date, and shipment events.
- Show the related shipment progress to the wholesale business.

Suggested internal roles:

- Owner/admin
- Inventory or order manager
- Fulfillment/dispatch staff

Full production planning, manufacturing equipment, and detailed bill-of-materials management are not required for the first version unless requested.

### Wholesale workspace

Main navigation:

- Overview
- Suppliers
- Purchase orders
- Warehouses
- Inventory
- Retailer orders
- Shipments
- Team and access

Responsibilities:

- Maintain supplier and retailer business records.
- Create a purchase order for a selected manufacturer.
- Route purchase orders through an internal approval step if required.
- Track manufacturer acceptance, partial fulfillment, and inbound shipment status.
- Maintain warehouses, their addresses, locations, and storage capacity.
- Confirm incoming goods on receipt and record them in the selected warehouse.
- Review retailer orders and accept, partially fulfill, or reject them.
- Allocate accepted retailer orders to a warehouse with sufficient stock.
- Prepare, dispatch, and track deliveries to retailers.

Suggested internal roles:

- Owner/admin and approver
- Purchasing/procurement
- Warehouse/inventory
- Retail order handling/dispatch

### Retailer workspace

Main navigation:

- Overview
- Browse products
- My orders
- Shipments or tracking
- Business profile

Responsibilities:

- Maintain the retailer business profile and delivery address.
- Browse products offered by its selected wholesale supplier.
- Create and submit an order.
- View order status, shipment events, and order history.
- Confirm receipt of a delivery.

The first version can keep retailer operations simple, while still allowing additional retailer team members later.

## 4. End-to-end workflows

### A. Manufacturer replenishes wholesale stock

1. Wholesale creates a purchase order for products and quantities.
2. If internal approval is enabled, an authorized wholesale owner/manager approves it.
3. The approved purchase order becomes visible to the selected manufacturer.
4. Manufacturer reviews stock and accepts, partially accepts, or rejects each line.
5. Accepted stock is prepared and dispatched; manufacturer records transporter and tracking details.
6. Wholesale sees inbound shipment progress.
7. On arrival, wholesale confirms the quantities received.
8. Received quantities are added to the chosen warehouse inventory.

Suggested status sequence:

Draft → Awaiting wholesale approval (if enabled) → Sent to manufacturer → Accepted/Partially accepted/Rejected → Preparing → Dispatched → In transit → Delivered → Received by wholesale

### B. Retailer orders from wholesale

1. Retailer browses products from a selected wholesale supplier.
2. Retailer submits an order.
3. Wholesale reviews the requested quantities and accepts, partially fulfills, or rejects the order.
4. Wholesale selects a warehouse with enough available stock and reserves that stock.
5. Wholesale prepares and dispatches the order, recording transporter and tracking details.
6. Wholesale and retailer can see the shipment timeline relevant to that order.
7. Retailer confirms receipt.

Suggested status sequence:

Draft → Submitted → Accepted/Partially accepted/Rejected → Allocated → Preparing → Dispatched → In transit → Delivered → Received by retailer

Status names and who can change them should be agreed before implementation.

## 5. Inventory and warehouse rules

Track these quantities separately:

- On hand: physically recorded stock in a warehouse.
- Reserved: stock committed to accepted orders but not yet shipped.
- Available: on hand minus reserved.
- Inbound: confirmed or expected stock that has not yet been received.

Stock should increase only when wholesale confirms an inbound delivery. Stock should be reserved when a retailer order is accepted and allocated, then reduced from on-hand when it ships. All changes should create inventory history records rather than silently overwriting a number.

For warehouse recommendations:

- Incoming manufacturer delivery: suggest a nearby wholesale warehouse with enough capacity.
- Outgoing retailer order: suggest a warehouse near the retailer with enough available stock.
- Let an authorized wholesale user review or override the recommendation.

For meaningful capacity calculations, each warehouse needs a capacity measure and products need compatible size/volume information. A simpler unit-count capacity can be used if that is preferred.

## 6. Interface direction

Visual direction: clean and moderate, with a light background, dark readable text, restrained teal accents, clear spacing, and simple icons.

- Use larger, bold text for the page title and a few important counts.
- Keep labels, descriptions, and table rows at a comfortable standard size.
- Use a consistent layout with a role-specific side navigation, visible business name, page title, filters, data tables, and clear action buttons.
- Manufacturer, wholesale, and retailer get distinct navigation and dashboards, but the same visual system.
- At first, dashboards show honest empty states. They must not imply that sample orders, stock, or shipments exist.
- Build responsive layouts for desktop and mobile.
- Use one website with role-based pages; separate subdomains are not required.

### Main screens

1. Welcome/sign-in/create-account page.
2. Account type and business registration form.
3. Role-specific overview dashboard.
4. Product and SKU list/detail/forms.
5. Purchase order list/detail and approval actions.
6. Warehouse and inventory list/detail, including stock history.
7. Retailer order list/detail and fulfillment actions.
8. Shipment timeline and tracking details.
9. Team and permissions page.

## 7. Data, backend, and security

### Database recommendation

Use PostgreSQL. The data is strongly connected: organizations own users, products, warehouses, and orders; orders contain lines; stock belongs to warehouses and SKUs; shipments belong to orders. PostgreSQL transactions help keep order and inventory changes consistent.

### Main records

- Organizations/businesses and business type
- Users, credentials, memberships, job roles, and permissions
- Manufacturer companies, brands, products, and SKUs
- Supplier and retailer relationships
- Warehouses and capacity
- Purchase orders and order lines
- Retailer orders and order lines
- Inventory balances and stock movement history
- Shipments, transporter details, tracking references, and shipment events
- Audit history for important actions

### Access and audit

Every user must be scoped to their organization and granted permissions for their job role. Manufacturer users see manufacturer records and relevant purchase orders; wholesale users see their supplier, warehouse, and retailer activity; retailer users see their own orders and relevant tracking.

A transaction can be shared with its counterpart without exposing that counterpart's unrelated records. Log who created, approved, received, dispatched, or changed an important record.

### Proposed application stack

- Frontend: React with JavaScript
- Backend: Node.js with JavaScript and an API
- Database: PostgreSQL

JavaScript is the requirement; do not convert the project to TypeScript. The exact backend framework and ORM can be selected when implementation begins.

## 8. Real-time behavior and external services

When a user creates or updates an order, stock record, or shipment event, the backend saves it to PostgreSQL and the relevant workspace should update promptly. Live screen-to-screen updates can use WebSockets or server-sent events once the core flows are working.

Manual shipment events provide shipment tracking in the first version. Actual vehicle GPS, carrier status feeds, payment processing, and automatic data feeds from named companies require separate integrations and are outside the initial scope.

## 9. AI plan

Do not make AI responsible for order approval, stock updates, inventory arithmetic, or shipment status changes.

Potential later features, after sufficient real data exists:

- Manufacturer: summarize unfulfilled purchase orders and suggest stock preparation priorities.
- Wholesale: suggest reorder quantities using retailer demand, available stock, inbound orders, and supplier lead time.
- Wholesale: recommend a suitable warehouse using location, capacity, and stock rules.
- Retailer: summarize order history and optionally suggest replenishment.
- Shared: a read-only assistant that answers questions using only data the signed-in user is allowed to see.

Warehouse selection and stock calculations should initially use clear deterministic rules. Any AI suggestion must be reviewable and confirmed by a user. If an external AI provider is connected, only the minimum necessary business data should be sent.

## 10. Suggested implementation order

1. Agree the account, business, team invitation, and role rules.
2. Agree the purchase-order, retailer-order, stock, and shipment status transitions.
3. Define the PostgreSQL data model and organization-level access rules.
4. Build sign-up, sign-in, and role-based routing.
5. Build manufacturer catalog, stock, and purchase-order handling.
6. Build wholesale supplier orders, warehouse receipt, inventory, and retailer fulfillment.
7. Build retailer catalog, order creation, and tracking.
8. Add shipment timelines, audit history, and live UI updates.
9. Consider AI only after real operational data exists.

## 11. Decisions to resolve before implementation

1. When a business type signs up, does the first registrant create a new business workspace? Proposed: yes.
2. Do additional group members join through an invitation from that workspace's admin? Proposed: yes.
3. Can one email belong to more than one business type? Proposed first version: no; one account has one business type.
4. Does wholesale require an owner/manager approval before sending a purchase order to a manufacturer? Proposed: make this permission-based.
5. Should warehouse capacity be measured by unit count or product volume?
6. Which product fields are required: SKU, brand, pack size, unit, price, barcode, batch, expiry?
7. Should prices and invoices be tracked, while leaving actual online payment out of scope?
8. Are shipment events entered manually in the first version? Proposed: yes.
9. Which AI suggestions are valuable after enough real records have accumulated?

