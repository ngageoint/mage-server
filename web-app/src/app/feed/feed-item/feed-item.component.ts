import { Component, input, inject, computed } from '@angular/core';
import { Feed, StyledFeature } from '@ngageoint/mage.web-core-lib/feed';
import { SidebarService } from 'src/app/sidebar/sidebar.service';
import { contentPathOfIcon } from '@ngageoint/mage.web-core-lib/static-icon';
import { SessionService } from 'mage-web-app/http/session.service';
import { MapService } from '../../map/map.service';
import { MomentPipe } from '../../moment/moment.pipe';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatCardModule } from '@angular/material/card';
import { MatListModule } from '@angular/material/list';
import { getFeedItemContent } from './feed-item.component.utils';
import { GeometryModule } from '../../geometry/geometry.module';
import { FeedIconModule } from '@ngageoint/mage.web-core-lib/feed/feed-icon'
import { MapClipComponent } from '../../map/clip/clip.component';
import { MomentModule } from 'mage-web-app/moment/moment.module';

@Component({
    selector: 'feed-item',
    templateUrl: './feed-item.component.html',
    styleUrls: ['./feed-item.component.scss'],
    imports: [
      MatToolbarModule,
      MatIconModule,
      MatButtonModule,
      MatCardModule,
      MatListModule,
      GeometryModule,
      FeedIconModule,
      MapClipComponent,
      MomentModule
    ]
})
export class FeedItemComponent {
  readonly feed = input.required<Feed>();
  readonly item = input.required<StyledFeature>();

  readonly content = computed(() => getFeedItemContent(this.feed(), this.item()));

  readonly timestamp = computed(() => this.content().timestamp); // replacing original 'date'
  readonly primary = computed(() => this.content().primary);
  readonly secondary = computed(() => this.content().secondary);
  readonly hasContent = computed(() => this.content().hasContent);

  readonly mapFeature = computed(() => {
    const feed = this.feed();
    const item = this.item();

    if (!feed || !item) return undefined;

    const icon = feed.mapStyle?.icon;
    const mapStyle = icon? { iconUrl: `${contentPathOfIcon(icon)}?access_token=${this.sessionService.getToken()}` }
    : null;

    return { style: mapStyle, ...item };
   });

  readonly properties = computed(() => {
    const feed = this.feed();
    const itemProperties = this.item()?.properties;

    if (!feed || !itemProperties) return [];

    const schemaProperties = feed.itemPropertiesSchema?.properties;

    return Object.keys(itemProperties).map(
      key => {
        let value = itemProperties[key];
        if (key === feed.itemTemporalProperty) {
          value = this.momentPipe.transform(value);
        }
        return {
          key: schemaProperties?.[key]?.title || key,
          value,
        };
      }
    ).filter(property => property.value != null && property.value !== '')
  })

  private readonly sidebarService = inject(SidebarService);
  private readonly momentPipe = inject(MomentPipe);
  private readonly mapService = inject(MapService);
  private readonly sessionService = inject(SessionService);

  close(): void {
    this.sidebarService.deselectFeedItem(this.feed(), this.item());
  }

  onLocationClick(): void {
    this.mapService.zoomToFeatureInLayer(this.item(), `feed-${this.feed().id}`);
  }
}
