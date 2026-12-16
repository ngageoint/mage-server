import { Component, input, viewChild, inject, computed } from '@angular/core';
import { MatRipple, MatRippleModule } from '@angular/material/core';
import { Feed } from '@ngageoint/mage.web-core-lib/feed';
import { Feature } from 'geojson';
import { SidebarService } from '../../../sidebar/sidebar.service';
import { MapService } from '../../../map/map.service';
import { SessionService } from 'mage-web-app/http/session.service';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { getFeedItemContent } from '../feed-item.component.content';
import { MomentModule } from 'mage-web-app/moment/moment.module';
import { StaticIconModule } from '@ngageoint/mage.web-core-lib/static-icon'


@Component({
    selector: 'feed-item-summary',
    templateUrl: './feed-item-summary.component.html',
    styleUrls: ['./feed-item-summary.component.scss'],
    imports: [
      MatIconModule,
      MatRippleModule,
      MatCardModule,
      MomentModule,
      StaticIconModule
    ]
})
export class FeedItemSummaryComponent {
  readonly feed = input.required<Feed>();
  readonly item = input.required<Feature>();

  readonly ripple = viewChild.required(MatRipple);
  readonly content = computed(() => getFeedItemContent(this.feed(), this.item()))
  
  readonly timestamp = computed(() => this.content().timestamp);
  readonly primary = computed(() => this.content().primary);
  readonly secondary = computed(() => this.content().secondary);
  readonly hasContent = computed(() => this.content().hasContent);

  private readonly sidebarService = inject(SidebarService);
  private readonly mapService = inject(MapService);
  private readonly sessionService = inject(SessionService);

  get accessToken(): string | null {
    return this.sessionService.getToken();
  }

  onItemSelect(): void {
    this.sidebarService.selectFeedItem(this.feed(), this.item());
    this.mapService.zoomToFeatureInLayer(this.item(), `feed-${this.feed().id}`);
  }

  onRipple(): void {
    this.ripple().launch({
      centered: true
    })
  }
}
