import { Component, input, inject } from '@angular/core';
import { Feed, FeedService } from '@ngageoint/mage.web-core-lib/feed';
import { Feature } from 'geojson';
import { switchMap, of } from 'rxjs'
import { MatToolbarModule } from '@angular/material/toolbar'
import { FeedItemSummaryModule } from '../../feed/feed-item/feed-item-summary/feed-item-summary.module';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';

@Component({
    selector: 'feed-list',
    templateUrl: './feed-list.component.html',
    styleUrls: ['./feed-list.component.scss'],
    imports: [
      MatToolbarModule,
      FeedItemSummaryModule
    ]
})
export class FeedListComponent {
  private readonly feedService = inject(FeedService)
  readonly feed = input<Feed>();

  // allows the stream to be subscribed and unsubscribed to automatically, while also destroying old streams and starting new ones
  readonly items = toSignal(
    toObservable(this.feed).pipe(
      switchMap(feed => feed ? this.feedService.feedItems(feed.id) : of([]))
    ),
    { initialValue: [] as Feature[] }
  );
}
