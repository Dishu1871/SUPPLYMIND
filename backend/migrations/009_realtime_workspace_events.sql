CREATE OR REPLACE FUNCTION notify_supplymind_workspace_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  connected_organization_id UUID;
BEGIN
  IF NEW.action !~ '(PURCHASE_ORDER|RETAILER_ORDER|SHIPMENT|RECEIPT|DELIVERY|STOCK_ADJUSTED|INVENTORY_TRANSFERRED|CONNECTED)' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_notify(
    'supplymind_workspace_changes',
    json_build_object('organizationId', NEW.organization_id)::text
  );

  IF NEW.action IN ('MANUFACTURER_STOCK_ADJUSTED', 'MANUFACTURER_PURCHASE_ORDER_REVIEWED') THEN
    FOR connected_organization_id IN
      SELECT wholesale_organization_id
      FROM supplier_connections
      WHERE manufacturer_organization_id = NEW.organization_id
        AND status = 'ACTIVE'
    LOOP
      PERFORM pg_notify(
        'supplymind_workspace_changes',
        json_build_object('organizationId', connected_organization_id)::text
      );
    END LOOP;
  END IF;

  IF NEW.action IN ('WHOLESALE_SHIPMENT_RECEIVED', 'RETAILER_ORDER_REVIEWED', 'WHOLESALE_INVENTORY_TRANSFERRED') THEN
    FOR connected_organization_id IN
      SELECT retailer_organization_id
      FROM wholesale_retailer_connections
      WHERE wholesale_organization_id = NEW.organization_id
        AND status = 'ACTIVE'
    LOOP
      PERFORM pg_notify(
        'supplymind_workspace_changes',
        json_build_object('organizationId', connected_organization_id)::text
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER audit_events_notify_workspace_change
AFTER INSERT ON audit_events
FOR EACH ROW
EXECUTE FUNCTION notify_supplymind_workspace_change();
