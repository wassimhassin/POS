// Bridge contract shared with the C# host (Pos.Core/Bridge). Keep both sides in sync.
// Envelope:  { v: 1, id, type, payload }  →  { id, ok: true, result } | { id, ok: false, error }

export const BRIDGE_PROTOCOL_VERSION = 1;

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceMinor: number; // integer minor units (TND: millimes, 3 decimals)
  currency: string;
  stationId: string | null; // preparation station routing; null = no preparation ticket
  /** Phase 2.4F: sold out today per the cloud catalog ("Épuisé"); absent when on sale. */
  unavailable?: boolean;
}

// --- Printing (Phase 1.2) ---

export interface PrinterInfo {
  name: string;
  isDefault: boolean;
  isAvailable: boolean; // as reported by Windows; unreliable for many USB thermal drivers
  status: string;
  portName: string | null;
  driverName: string | null;
}

export type PaperWidthMm = 58 | 80;

export interface PrintDestination {
  id: string;
  name: string;
  kind: 'receipt' | 'station';
  printerName: string | null;
  paperWidthMm: PaperWidthMm;
}

/** sent = accepted by the Windows spooler; it does NOT prove the ticket came out of the printer. */
export type PrintJobStatus = 'queued' | 'printing' | 'sent' | 'failed' | 'uncertain';

export interface PrintJob {
  id: string;
  kind: 'receipt' | 'station';
  destinationId: string;
  destinationName: string;
  orderId: string;
  orderNumber: string;
  paperWidthMm: PaperWidthMm;
  copyNumber: number;
  reprintOf: string | null;
  status: PrintJobStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  lastPrinter: string | null;
  spoolerJobId: number | null;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
}

export interface EnqueueResult {
  jobs: PrintJob[];
  unroutedItems: string[];
}

// --- Shared orders through the branch LAN gateway (Phase 1.3) ---

export type GatewayConnectionState = 'not_configured' | 'connecting' | 'connected' | 'offline';

export interface GatewayStatus {
  state: GatewayConnectionState;
  terminalId: string;
  terminalName: string | null;
  branchName: string | null;
  gatewayUrl: string | null;
  lastError: string | null;
  since: string;
  pendingOperations: number;
}

export interface SharedOrderLine {
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
  stationId: string | null;
  /** Phase 2.4C: units already sent to preparation (the rest is "Nouveau"), and when the last of them were sent. */
  sentQuantity?: number;
  sentAt?: string | null;
  /** Phase 2.4D: the remark printed on preparation tickets, and the sent units taken back by corrections. */
  note?: string | null;
  voidedQuantity?: number;
}

/** Phase 2.4C (doc 24): the design's "Sur place", "À emporter" and "Comptoir". */
export type OrderMode = 'dine_in' | 'takeaway' | 'counter';

export interface SharedOrder {
  id: string;
  number: number;
  label: string | null;
  status: 'open' | 'submitted' | 'cancelled' | 'paid' | 'merged' | 'discarded';
  version: number;
  lines: SharedOrderLine[];
  itemCount: number;
  totalMinor: number;
  currency: string;
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  submittedByName: string | null;
  /** Phase 2.2C: the staff members (operators) who acted, when the branch has staff. */
  createdByOperatorName?: string | null;
  updatedByOperatorName?: string | null;
  submittedByOperatorName?: string | null;
  cancelledAt?: string | null;
  cancelledByOperatorName?: string | null;
  cancelReason?: string | null;
  cancelApprovedByName?: string | null;
  /** Phase 2.4A (doc 22): settlement, computed by the gateway in integer minor units. totalMinor stays the lines' total. */
  discountMinor?: number;
  netMinor?: number;
  paidMinor?: number;
  refundedMinor?: number;
  dueMinor?: number;
  discount?: OrderDiscount | null;
  payments?: OrderPayment[] | null;
  refunds?: OrderRefund[] | null;
  paidAt?: string | null;
  splitParts?: number | null;
  splitBaseMinor?: number | null;
  /** Phase 2.4C (doc 24): service, table and rounds. */
  mode?: OrderMode;
  tableId?: string | null;
  tableNumber?: number | null;
  spaceName?: string | null;
  covers?: number | null;
  customerName?: string | null;
  billRequestedAt?: string | null;
  mergedIntoId?: string | null;
  mergedIntoNumber?: number | null;
  mergedAt?: string | null;
  discardedAt?: string | null;
  rounds?: number;
  lastSentAt?: string | null;
  /** Phase 2.4D: where each preparation station stands (the least advanced of its tickets). */
  prep?: PrepStationState[] | null;
  prepRevision?: number;
}

// --- Phase 2.4D: preparation, printers and kitchen displays (doc 25). ---

export type PrepStatus = 'todo' | 'preparing' | 'ready' | 'served' | 'cancelled';
export type PrepKind = 'order' | 'void' | 'cancel';

export interface PrepStationState {
  stationId: string;
  status: PrepStatus;
  items: number;
  sentAt: string;
  readyAt: string | null;
  servedAt: string | null;
}

export interface PrepTicketLine {
  name: string;
  quantity: number;
  note: string | null;
}

export interface PrepTicket {
  id: string;
  orderId: string;
  orderNumber: number;
  round: number;
  stationId: string;
  kind: PrepKind;
  status: PrepStatus;
  version: number;
  lines: PrepTicketLine[];
  itemCount: number;
  mode: OrderMode;
  tableNumber: number | null;
  spaceName: string | null;
  customerName: string | null;
  covers: number | null;
  operatorName: string | null;
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  orderStatus: 'open' | 'paid' | 'merged' | 'discarded' | 'cancelled';
}

export interface OrderPrepState {
  orderId: string;
  revision: number;
  stations: PrepStationState[];
}

export type PrinterConnection = 'usb' | 'lan' | 'bt';
export type PrinterDestination = 'ticket' | 'kitchen' | 'bar' | 'counter';

export interface BranchPrinter {
  id: string;
  name: string;
  model: string | null;
  connection: PrinterConnection;
  address: string;
  port: number | null;
  destinations: PrinterDestination[];
  enabled: boolean;
  paperWidthMm: PaperWidthMm;
  copies: number;
  cut: boolean;
  hostTerminalId: string | null;
  hostTerminalName: string | null;
  version: number;
  health: 'unknown' | 'ok' | 'error';
  lastError: string | null;
  checkedAt: string | null;
}

export interface PrintAlert {
  jobId: string;
  printerId: string | null;
  printerName: string;
  stationId: string;
  orderNumber: string;
  status: 'queued' | 'failed' | 'uncertain';
  error: string | null;
  attempts: number;
  at: string;
}

export interface PrintersSnapshot {
  revision: number;
  printers: BranchPrinter[];
  alerts: PrintAlert[];
}

export interface PrinterTestResult {
  ok: boolean;
  error: string | null;
}

export interface SavePrinterRequest {
  operationId: string;
  printerId: string | null;
  expectedVersion: number | null;
  name: string;
  model: string | null;
  connection: PrinterConnection;
  address: string;
  port: number | null;
  destinations: PrinterDestination[];
  enabled: boolean;
  paperWidthMm: PaperWidthMm;
  copies: number;
  cut: boolean;
  approvalToken: string | null;
}

// --- Phase 2.4C: floor plan (doc 24). Design coordinates: a 920 × 550 plan on a 20-unit grid. ---

export type TableShape = 'round' | 'square' | 'rect';

export interface FloorSpace {
  id: string;
  name: string;
}

export interface FloorTable {
  id: string;
  number: number;
  spaceId: string;
  shape: TableShape;
  x: number;
  y: number;
  w: number;
  h: number;
  capacity: number;
}

export interface FloorLayout {
  revision: number;
  spaces: FloorSpace[];
  tables: FloorTable[];
  updatedAt?: string | null;
  updatedByName?: string | null;
}

export interface OrderHistory {
  orders: SharedOrder[];
  more: boolean;
}

export type PaymentMethod = 'cash' | 'card';
export type PaymentAllocation = 'part' | 'items' | 'custom';

export interface PaymentItem {
  productId: string;
  units: number;
}

export interface OrderPayment {
  id: string;
  seq: number;
  method: PaymentMethod;
  amountMinor: number;
  tenderedMinor: number;
  changeMinor: number;
  allocation: PaymentAllocation | null;
  partIndex: number | null;
  partCount: number | null;
  items: PaymentItem[] | null;
  label: string | null;
  operatorName: string | null;
  terminalName: string;
  at: string;
}

export interface OrderRefund {
  id: string;
  seq: number;
  method: PaymentMethod;
  amountMinor: number;
  reason: string;
  operatorName: string | null;
  approvedByName: string | null;
  terminalName: string;
  at: string;
}

/** kind 'pct': value in thousandths of a percent (10 % = 10000); 'amount': minor units. */
export interface OrderDiscount {
  kind: 'pct' | 'amount';
  value: number;
  amountMinor: number;
  reason: string;
  operatorName: string | null;
  approvedByName: string | null;
  at: string;
}

/** Phase 2.2C: operational permissions checked by the gateway. */
export type StaffPermission = 'orders' | 'orders.cancel' | 'payments' | 'refunds' | 'discount' | 'reports' | 'terminals' | 'stock.adjust';

export interface OperatorInfo {
  id: string;
  name: string;
  role: 'caissier' | 'serveur' | 'manager' | string;
  permissions: StaffPermission[];
}

/** required: the branch has staff, so shared orders need a signed-in operator (PIN screen). */
export interface OperatorState {
  required: boolean;
  pinLength: number;
  current: OperatorInfo | null;
  /** Phase 2.3: the gateway reported its staff since the POS started (false: offline since start). */
  known: boolean;
}

// --- Phase 2.3: setup wizard (doc 21) ---

export interface SetupState {
  mode: 'business' | 'development';
  completed: boolean;
  role: 'main' | 'secondary' | null;
  paired: boolean;
  branchName: string | null;
  terminalName: string | null;
  defaultCloudUrl: string | null;
  version: string;
}

export interface LocalGatewayState {
  state: 'absent' | 'setup' | 'ready';
  fingerprint: string | null;
  version: string | null;
}

export interface ActivationResult {
  organizationName: string;
  businessName: string;
  branchId: string;
  branchName: string;
  fingerprint: string;
}

export interface PairResult {
  branchName: string;
  terminalName: string;
  role: 'main' | 'secondary';
}

export interface DiscoveredGateway {
  url: string;
  address: string;
  branchName: string;
}

export interface BranchStatus {
  branchName: string;
  businessName: string | null;
  organizationName: string | null;
  cloudLinked: boolean;
  cloudLastSuccessAt: string | null;
  cloudLastError: string | null;
  cloudPending: number;
  catalogMode: 'local' | 'cloud';
  catalogRevision: number | null;
  activeProducts: number;
  staffRevision: number | null;
  staffMembers: number;
  activeTerminals: number;
}

export interface EnrollmentCode {
  code: string;
  expiresAt: string;
  terminalName: string;
  fingerprint: string;
}

export interface PrintTestResult {
  outcome: 'sent' | 'notsent' | 'uncertain';
  error: string | null;
}

export interface ApprovalResult {
  token: string;
  approverName: string;
  expiresAt: string;
}

export interface GatewayNotice {
  id: number;
  tone: 'ok' | 'warning';
  message: string;
  at: string;
}

export interface GatewaySnapshot {
  status: GatewayStatus;
  orders: SharedOrder[];
  notices: GatewayNotice[];
  /** Phase 2.2B/2.2C: cloud catalog revision applied on this till; the product grid reloads when it changes. */
  catalogRevision: number | null;
  operator: OperatorState;
  /** Phase 2.4C: the branch floor plan (kept by the till while the gateway is unreachable). */
  floor?: FloorLayout | null;
  /** Phase 2.4D: the branch printer registry and the preparation print alerts. */
  printers?: PrintersSnapshot | null;
  /** Phase 2.4F: customer QR requests (pending and recently decided). */
  qr?: QrRequestsSnapshot | null;
  /** Phase 2.4G: the branch stock (gateway authority). */
  stock?: StockSnapshot | null;
}

// --- Phase 2.4G: stock (doc 28) ---

export type StockStatus = 'ok' | 'low' | 'out' | 'none';
export type StockKind = 'in' | 'out' | 'adj' | 'sale' | 'inv';

export interface StockItemInfo {
  productId: string;
  name: string;
  category: string;
  tracked: boolean;
  quantity: number;
  threshold: number;
  unit: string;
  reserved: number;
  available: number;
  status: StockStatus;
  version: number;
}

export interface StockMovementInfo {
  id: string;
  productId: string;
  productName: string;
  kind: StockKind;
  delta: number;
  previous: number;
  next: number;
  reason: string;
  note: string | null;
  byName: string | null;
  approvedByName: string | null;
  reference: string | null;
  at: string;
}

export interface StockInventoryInfo {
  id: string;
  status: 'draft' | 'validated' | 'discarded';
  scope: string;
  scopeName: string;
  counts: Record<string, number>;
  startedAt: string;
  startedBy: string | null;
  closedAt: string | null;
  validatedBy: string | null;
  lines: { productId: string; name: string; expected: number; counted: number; diff: number }[];
  total: number;
  counted: number;
}

export interface StockSnapshot {
  revision: number;
  blockOversell: boolean;
  items: StockItemInfo[];
  movements: StockMovementInfo[];
  draft: StockInventoryInfo | null;
  inventories: StockInventoryInfo[];
}

export interface StockAvailability {
  revision: number;
  blockOversell: boolean;
  items: StockItemInfo[];
}


// --- Phase 2.4F: customer QR ordering (doc 27) ---

export type QrRequestStatus = 'pending' | 'accepted' | 'rejected' | 'preparing' | 'ready' | 'served' | 'cancelled';

export interface QrRequestLine {
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  note: string | null;
}

export interface QrRequestInfo {
  id: string;
  status: QrRequestStatus;
  tableId: string;
  tableNumber: number | null;
  spaceName: string | null;
  customerName: string | null;
  lines: QrRequestLine[];
  itemCount: number;
  totalMinor: number;
  currency: string;
  submittedAt: string;
  receivedAt: string;
  reason: string | null;
  orderId: string | null;
  orderNumber: number | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decidedVia: string | null;
  version: number;
}

export interface QrRequestsSnapshot {
  enabled: boolean;
  mode: 'approval' | 'auto';
  cloudOnline: boolean;
  lastPollAt: string | null;
  requests: QrRequestInfo[];
}

export interface QrDecisionResult {
  request: QrRequestInfo;
  order: SharedOrder | null;
}

/** The design's refusal reasons (alert dialog); "Autre" asks for a short text. */
export const QR_REJECT_REASONS = ['Produit indisponible', 'Prix modifié', 'Commande en double', 'Client parti', 'Erreur de saisie'] as const;

export interface OperationResult {
  operationId: string;
  position: number;
  replayed: boolean;
  order: SharedOrder;
  printIntents: { stationId: string; printJobId: string }[];
  unroutedItems: string[];
  /** Phase 2.4C: the other order changed by the operation (the source of a merge). */
  related?: SharedOrder[] | null;
}

export interface EnrollResult {
  branchId: string;
  branchName: string;
  terminalId: string;
  terminalName: string;
}

/** Host → UI push messages (no request id). */
export interface HostEvents {
  'gateway.changed': GatewaySnapshot;
}

export interface PrintPreview {
  jobId: string;
  paperWidthMm: PaperWidthMm;
  text: string;
}

export interface DraftLineInput {
  productId: string;
  quantity: number;
}

export interface DraftLine {
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}

export interface DraftOrder {
  id: string;
  currency: string;
  lines: DraftLine[];
  itemCount: number;
  totalMinor: number;
  updatedAt: string;
}

export type ClientLogLevel = 'info' | 'warn' | 'error';

/** Allowlisted commands. The host rejects anything not listed here. */
export interface BridgeCommands {
  'products.list': { request: Record<string, never>; response: Product[] };
  'draft.load': { request: Record<string, never>; response: DraftOrder | null };
  'draft.save': { request: { orderId: string | null; lines: DraftLineInput[] }; response: DraftOrder };
  'draft.clear': { request: { orderId: string }; response: { cleared: boolean } };
  'log.client': { request: { level: ClientLogLevel; message: string; detail?: string }; response: Record<string, never> };
  'printers.list': { request: Record<string, never>; response: PrinterInfo[] };
  'print.destinations.list': { request: Record<string, never>; response: PrintDestination[] };
  'print.destinations.update': {
    request: { id: string; printerName: string | null; paperWidthMm: PaperWidthMm };
    response: PrintDestination;
  };
  'routing.update': { request: { productId: string; stationId: string | null }; response: Record<string, never> };
  'print.receipt': { request: { orderId: string; confirmDuplicate: boolean }; response: EnqueueResult };
  'print.tickets': { request: { orderId: string; confirmDuplicate: boolean }; response: EnqueueResult };
  'print.jobs.list': { request: Record<string, never>; response: PrintJob[] };
  'print.jobs.preview': { request: { jobId: string }; response: PrintPreview };
  'print.jobs.retry': { request: { jobId: string }; response: PrintJob };
  'print.jobs.reprint': { request: { jobId: string; confirmDuplicate: boolean }; response: EnqueueResult };
  'gateway.state': { request: Record<string, never>; response: GatewaySnapshot | null };
  'gateway.enroll': { request: { url: string; fingerprint: string; code: string }; response: EnrollResult };
  'gateway.unpair': { request: { confirm: boolean; discardPending: boolean }; response: GatewaySnapshot | null };
  'shared.create': { request: { operationId: string; label: string | null }; response: OperationResult };
  'shared.addItem': {
    request: { operationId: string; orderId: string; productId: string; quantity: number };
    response: OperationResult;
  };
  'shared.setQuantity': {
    request: { operationId: string; orderId: string; productId: string; quantity: number; expectedVersion: number };
    response: OperationResult;
  };
  'shared.submit': { request: { operationId: string; orderId: string; expectedVersion: number }; response: OperationResult };
  'shared.cancel': {
    request: { operationId: string; orderId: string; expectedVersion: number; reason: string; approvalToken: string | null };
    response: OperationResult;
  };
  // Phase 2.4A (doc 22): checkout on the gateway
  'checkout.pay': {
    request: {
      operationId: string;
      orderId: string;
      expectedVersion: number;
      method: PaymentMethod;
      amountMinor: number;
      tenderedMinor: number | null;
      allocation: PaymentAllocation | null;
      partIndex: number | null;
      partCount: number | null;
      items: PaymentItem[] | null;
    };
    response: OperationResult;
  };
  'checkout.discount': {
    request: {
      operationId: string;
      orderId: string;
      expectedVersion: number;
      kind: 'pct' | 'amount' | null;
      value: number;
      reason: string | null;
      approvalToken: string | null;
    };
    response: OperationResult;
  };
  'checkout.refund': {
    request: {
      operationId: string;
      orderId: string;
      expectedVersion: number;
      method: PaymentMethod;
      amountMinor: number;
      reason: string;
      approvalToken: string | null;
    };
    response: OperationResult;
  };
  'checkout.receipt': { request: { orderId: string; confirmDuplicate: boolean }; response: EnqueueResult };
  'operator.login': { request: { pin: string }; response: GatewaySnapshot };
  'operator.lock': { request: { reason: 'lock' | 'logout' }; response: GatewaySnapshot };
  'operator.authorize': { request: { pin: string; action: StaffPermission; orderId: string | null }; response: ApprovalResult };
  // Phase 2.3 (doc 21)
  'setup.state': { request: Record<string, never>; response: SetupState };
  'setup.complete': { request: Record<string, never>; response: SetupState };
  'setup.localGateway': { request: Record<string, never>; response: LocalGatewayState };
  'setup.discover': { request: Record<string, never>; response: DiscoveredGateway[] };
  'setup.main.activate': { request: { cloudUrl: string; code: string; cloudPin: string | null }; response: ActivationResult };
  'setup.main.register': { request: { name: string }; response: PairResult };
  'setup.secondary.pair': { request: { url: string; code: string }; response: PairResult };
  'gateway.branchStatus': { request: Record<string, never>; response: BranchStatus };
  'terminal.enrollCode': { request: { name: string }; response: EnrollmentCode };
  'print.test': { request: { printerName: string; paperWidthMm: PaperWidthMm; destinationName: string | null }; response: PrintTestResult };
  // Phase 2.4B (doc 23): cash sessions on the gateway
  'cash.current': { request: Record<string, never>; response: { session: CashSession | null } };
  'cash.list': { request: Record<string, never>; response: { sessions: CashSession[] } };
  'cash.get': { request: { sessionId: string }; response: CashSession };
  'cash.open': { request: { operationId: string; floatMinor: number; note: string | null }; response: CashOperationResult };
  'cash.movement': {
    request: {
      operationId: string;
      sessionId: string;
      expectedVersion: number;
      kind: CashMovementKind;
      amountMinor: number;
      reason: string;
      note: string | null;
      approvalToken: string | null;
    };
    response: CashOperationResult;
  };
  'cash.count': {
    request: {
      operationId: string;
      sessionId: string;
      expectedVersion: number;
      mode: CashCountMode;
      counts: Record<string, number> | null;
      countedMinor: number | null;
    };
    response: CashOperationResult;
  };
  'cash.close': {
    request: { operationId: string; sessionId: string; expectedVersion: number; reason: string | null; approvalToken: string | null };
    response: CashOperationResult;
  };
  'cash.print': { request: { sessionId: string; confirmDuplicate: boolean; operationId?: string }; response: EnqueueResult };
  // Phase 2.4C (doc 24): tables, service and history. The gateway enforces every rule and permission.
  'till.state.load': { request: Record<string, never>; response: { json: string | null } };
  'till.state.save': { request: { json: string | null }; response: Record<string, never> };
  'order.save': {
    request: {
      operationId: string;
      orderId: string | null;
      expectedVersion: number | null;
      mode: OrderMode;
      tableId: string | null;
      covers: number | null;
      customerName: string | null;
      lines: { productId: string; quantity: number; note?: string | null }[];
      send: boolean;
      /** Phase 2.4D: a manager's approval when sent units are taken back (correction) without orders.cancel. */
      approvalToken?: string | null;
    };
    response: OperationResult;
  };
  'order.transfer': { request: { operationId: string; orderId: string; expectedVersion: number; tableId: string }; response: OperationResult };
  'order.merge': {
    request: { operationId: string; orderId: string; expectedVersion: number; targetOrderId: string; targetExpectedVersion: number };
    response: OperationResult;
  };
  'order.bill': { request: { operationId: string; orderId: string; expectedVersion: number; requested: boolean }; response: OperationResult };
  'order.discard': { request: { operationId: string; orderId: string; expectedVersion: number }; response: OperationResult };
  'order.history': {
    request: { q: string | null; status: string | null; mode: OrderMode | null; from: string | null; to: string | null; limit: number | null; before: number | null };
    response: OrderHistory;
  };
  'floor.get': { request: Record<string, never>; response: FloorLayout };
  'floor.save': {
    request: { operationId: string; expectedRevision: number; spaces: FloorSpace[]; tables: FloorTable[]; approvalToken: string | null };
    response: FloorLayout;
  };
  // Phase 2.4D (doc 25): preparation, printers, print alerts and the provisional bill.
  'prep.order': { request: { operationId: string; orderId: string; status: 'ready' | 'served' }; response: OrderPrepState };
  'prep.tickets': { request: { station: string | null }; response: PrepTicket[] };
  'prep.status': { request: { operationId: string; ticketId: string; expectedVersion: number; status: PrepStatus }; response: PrepTicket };
  'printers.registry': { request: Record<string, never>; response: PrintersSnapshot };
  'printers.save': { request: SavePrinterRequest; response: BranchPrinter };
  'printers.delete': { request: { operationId: string; printerId: string; expectedVersion: number; approvalToken: string | null }; response: PrintersSnapshot };
  'printers.test': { request: { printerId: string }; response: PrinterTestResult };
  'print.alert': { request: { operationId: string; jobId: string; action: 'retry' | 'reprint' | 'ack'; confirmDuplicate: boolean }; response: PrintersSnapshot };
  'print.bill': { request: { orderId: string }; response: EnqueueResult };
  // Phase 2.4F (doc 27): customer QR requests, decided by the signed-in operator.
  'qr.accept': { request: { requestId: string }; response: QrDecisionResult };
  'qr.reject': { request: { requestId: string; reason: string }; response: QrRequestInfo };
  // Phase 2.4G (doc 28): stock, applied by the gateway (sensitive changes carry a manager's approval token).
  'stock.get': { request: Record<string, never>; response: StockSnapshot };
  'license.get': { request: Record<string, never>; response: TillLicense }; // Phase 2.5
  'stock.move': {
    request: { operationId: string; productId: string; kind: 'in' | 'out' | 'adj'; quantity: number; reason: string; note: string | null; approvalToken: string | null };
    response: StockItemInfo;
  };
  'stock.settings': {
    request: { operationId: string; productId: string; tracked: boolean | null; threshold: number | null; unit: string | null; approvalToken: string | null };
    response: StockItemInfo;
  };
  'stock.inventory.start': { request: { operationId: string; scope: string }; response: StockInventoryInfo };
  'stock.inventory.count': { request: { inventoryId: string; productId: string; counted: number | null }; response: StockInventoryInfo };
  'stock.inventory.validate': { request: { operationId: string; inventoryId: string; approvalToken: string | null }; response: StockInventoryInfo };
  'stock.inventory.discard': { request: { operationId: string; inventoryId: string }; response: StockInventoryInfo };
}

export type BridgeCommand = keyof BridgeCommands;

// --- Phase 2.4B: cash sessions (doc 23). Amounts are integer millimes; the gateway computes every figure. ---

export type CashMovementKind = 'in' | 'out';
export type CashCountMode = 'denom' | 'manual';

export interface CashMovement {
  id: string;
  seq: number;
  kind: CashMovementKind;
  amountMinor: number;
  reason: string;
  note: string | null;
  operatorName: string | null;
  approvedByName: string | null;
  at: string;
}

export interface CashCount {
  seq: number;
  mode: CashCountMode;
  counts: Record<string, number> | null;
  countedMinor: number;
  expectedMinor: number;
  diffMinor: number;
  operatorName: string | null;
  at: string;
}

export interface CashReport {
  ordersCount: number;
  salesMinor: number;
  cashSalesMinor: number;
  cashPayments: number;
  cardSalesMinor: number;
  cardPayments: number;
  refundsMinor: number;
  cashRefundsMinor: number;
  discountMinor: number;
  cancelledCount: number;
  cancelledMinor: number;
  insMinor: number;
  outsMinor: number;
  partialOrders: number;
  partialMinor: number;
  partialCashMinor: number;
  pendingOrders: number;
}

/** Expected and difference are null when masked (blind count: operators without the reports permission). */
export interface CashSession {
  id: string;
  code: string;
  number: number;
  terminalId: string;
  terminalName: string;
  status: 'open' | 'closed';
  version: number;
  floatMinor: number;
  openNote: string | null;
  openedAt: string;
  openedByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  movements: CashMovement[];
  report: CashReport;
  masked: boolean;
  expectedMinor: number | null;
  countedMinor: number | null;
  diffMinor: number | null;
  balanced: boolean | null;
  countMode: CashCountMode | null;
  counts: Record<string, number> | null;
  diffReason: string | null;
  approvedByName: string | null;
  recounts: number;
  lastCount: CashCount | null;
}

export interface CashOperationResult {
  operationId: string;
  replayed: boolean;
  session: CashSession;
}

export interface BridgeErrorBody {
  code: string;
  message: string;
}

export type BridgeResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: BridgeErrorBody };

/** Phase 2.5 (doc 30): the branch's subscription as the gateway's signed license says. */
export interface TillLicense {
  state: 'ok' | 'renew' | 'grace' | 'expired' | 'suspended' | 'pending' | 'unlicensed' | 'invalid';
  label: string;
  detail: string;
  canSell: boolean;
  plan: string | null;
  planName: string | null;
  validUntil: string | null;
  verifyBy: string | null;
  lastVerifiedAt: string | null;
  terminalLimit: number;
  waiterLimit: number;
  features: string[];
  clockRollback: boolean;
}
