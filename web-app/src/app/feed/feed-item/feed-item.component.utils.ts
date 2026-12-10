import { Feed } from '@ngageoint/mage.web-core-lib/feed';
import { Feature } from 'geojson';

// Expected output
export interface FeedItemContent {
    timestamp?: number;
    primary?: string;
    secondary?: string;
    hasContent?: boolean
}

// What's called
export function getFeedItemContent(
    feed: Feed | undefined,
    item: Feature | undefined,
): FeedItemContent {
    const properties = item?.properties;

    const timestamp = propertyValue(properties, feed?.itemTemporalProperty);
    const primary = propertyValue(properties, feed?.itemPrimaryProperty);
    const secondary = propertyValue(properties, feed?.itemSecondaryProperty);
    const hasContent = timestamp != null || primary != null || secondary != null;

    return { timestamp, primary, secondary, hasContent }
}

// Internal Helper Function
function propertyValue(
    properties: Feature['properties'] | undefined,
    name: string | undefined
) {
    if (!name || !properties) return undefined;
    return properties[name] ?? undefined;
}