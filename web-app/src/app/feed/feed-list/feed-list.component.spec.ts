import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MatDividerModule } from '@angular/material/divider';
import { MatListModule as MatListModule } from '@angular/material/list';
import { MatToolbarModule } from '@angular/material/toolbar';
import { Feed, FeedService } from '@ngageoint/mage.web-core-lib/feed';
import { of } from 'rxjs';
import { FeedListComponent } from './feed-list.component';

describe('FeedComponent', () => {
  let component: FeedListComponent;
  let fixture: ComponentFixture<FeedListComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
    imports: [MatToolbarModule,
        MatDividerModule,
        MatListModule,
        FeedListComponent],
    providers: [
      provideHttpClient(withInterceptorsFromDi()),
      { provide: FeedService, useValue: { feedItems: () => of([]) } }
    ]
})
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(FeedListComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('feed', { id: '1', service: 's', topic: 't', title: 'Test Feed' } as Feed);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should render the feed title', () => {
    expect(fixture.nativeElement.querySelector('.feed__title').textContent).toContain('Test Feed');
  });
});
