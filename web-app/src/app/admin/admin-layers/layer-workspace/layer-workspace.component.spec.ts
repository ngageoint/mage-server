import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, Subject } from 'rxjs';
import { SessionService } from '../../../http/session.service';
import { LayersService } from '../layers.service';
import { LayerWorkspaceComponent } from './layer-workspace.component';

describe('Full-page layer workspace', () => {
  let permissions: Set<string>;
  let layers: jasmine.SpyObj<LayersService>;

  beforeEach(() => {
    permissions = new Set(['CREATE_LAYER', 'READ_LAYER_ALL']);
    layers = jasmine.createSpyObj('LayersService', ['getLayers', 'createLayer']);
    layers.getLayers.and.returnValue(of([{ id: 7, name: 'Training saved', type: 'Feature', state: 'available' }]));
    TestBed.configureTestingModule({
      imports: [LayerWorkspaceComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: LayersService, useValue: layers },
        { provide: SessionService, useValue: { user: { id: 'fictional-user' }, hasPermission: (p: string) => permissions.has(p) } },
        { provide: MatSnackBar, useValue: { open: () => ({ onAction: () => new Subject<void>() }) } }
      ]
    });
  });

  it('renders the page and inline form without opening a creation dialog, Layer catalog button, or writing a layer', () => {
    const fixture = TestBed.createComponent(LayerWorkspaceComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.sources')).toBeTruthy();
    expect(fixture.nativeElement.textContent).not.toContain('Layer catalog');
    fixture.componentInstance.chooseSource('Feature');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('mage-admin-layer-create .layer-form')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('mat-dialog-content')).toBeNull();
    expect(layers.createLayer).not.toHaveBeenCalled();
  });

  it('keeps several independently saved layers available while adding the next one', () => {
    TestBed.overrideComponent(LayerWorkspaceComponent, { set: { template: '' } });
    const component = TestBed.createComponent(LayerWorkspaceComponent).componentInstance;
    component.onCreated({ id: 8, name: 'Training clinics', type: 'Feature' });
    component.onCreated({ id: 9, name: 'Training parks', type: 'GeoPackage' });
    expect(component.openLayers().map(l => l.id)).toEqual(['8', '9']);
    component.showAdd();
    expect(component.mode()).toBe('add');
    component.select('8');
    expect(component.selectedId()).toBe('8');
    component.onLayerChange({ id: 8, name: 'Renamed clinics', type: 'Feature' });
    expect(component.openLayers()[0].name).toBe('Renamed clinics');
  });

  it('does not switch source and discard a draft without confirmation', () => {
    TestBed.overrideComponent(LayerWorkspaceComponent, { set: { template: '' } });
    const component = TestBed.createComponent(LayerWorkspaceComponent).componentInstance;
    component.chooseSource('Feature');
    (component as any).createForm = () => ({ dirty: true });
    spyOn(window, 'confirm').and.returnValue(false);
    component.chooseSource('GeoPackage');
    expect(component.source()).toBe('Feature');
  });

  it('prevents navigation while any layer write is active', () => {
    TestBed.overrideComponent(LayerWorkspaceComponent, { set: { template: '' } });
    const component = TestBed.createComponent(LayerWorkspaceComponent).componentInstance;
    spyOn(window, 'alert');
    component.createBusy.set(true);
    expect(component.canDeactivate()).toBeFalse();
    component.createBusy.set(false);
    expect(component.canDeactivate()).toBeTrue();
  });

  it('does not offer source creation to a role without permission', () => {
    permissions.clear();
    const fixture = TestBed.createComponent(LayerWorkspaceComponent);
    fixture.detectChanges();
    fixture.componentInstance.chooseSource('Feature');
    expect(fixture.componentInstance.source()).toBeNull();
    expect(fixture.nativeElement.querySelector('.sources')).toBeNull();
  });
});
