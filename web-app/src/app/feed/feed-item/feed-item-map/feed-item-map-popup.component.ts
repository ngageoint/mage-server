import { Component, input, computed, inject } from '@angular/core';
import { Feature } from 'geojson';
import { SidebarService } from 'src/app/sidebar/sidebar.service';
import { Feed } from '@ngageoint/mage.web-core-lib/feed';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MomentModule } from 'src/app/moment/moment.module';
import { getFeedItemContent } from '../feed-item.component.content';

@Component({
    selector: 'feed-item-map-popup',
    templateUrl: './feed-item-map-popup.component.html',
    styleUrls: ['./feed-item-map-popup.component.scss'],
    imports: [
      MatIconModule,
      MatButtonModule,
      MomentModule,
    ]
})
export class FeedItemMapPopupComponent{
  readonly feed = input.required<Feed>();
  readonly item = input.required<Feature>();

  readonly content = computed(() => getFeedItemContent(this.feed(), this.item()))
  
  readonly timestamp = computed(() => this.content().timestamp);
  readonly primary = computed(() => this.content().primary);
  readonly secondary = computed(() => this.content().secondary);
  readonly hasContent = computed(() => this.content().hasContent);
  
  private readonly sidebarService = inject(SidebarService)

  onInfo(): void {
    this.sidebarService.selectFeedItem(this.feed(), this.item());
  }
}
