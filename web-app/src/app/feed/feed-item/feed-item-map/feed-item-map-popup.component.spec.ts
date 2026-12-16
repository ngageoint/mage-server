import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { FeedItemMapPopupComponent } from './feed-item-map-popup.component';
import { SidebarService } from 'src/app/sidebar/sidebar.service';


describe('FeedItemMapPopupComponent', () => {
  let component: FeedItemMapPopupComponent;
  let fixture: ComponentFixture<FeedItemMapPopupComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      imports: [FeedItemMapPopupComponent],
      providers: [
        { provide: SidebarService, useValue: { selectFeedItem: () => {} } }
      ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(FeedItemMapPopupComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('feed', { id: 'test', service: 'svc', topic: 'tpc', title: 'Test Feed' } as any);
    fixture.componentRef.setInput('item', {  } as any);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
