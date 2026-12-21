import { NgModule } from '@angular/core';
import { LayerDashboardComponent } from './dashboard/layer-dashboard.component';
import { LayerWorkspaceComponent } from './layer-workspace/layer-workspace.component';
import { LayersService } from './layers.service';

@NgModule({
    imports: [
        LayerDashboardComponent,
        LayerWorkspaceComponent
    ],
    providers: [
        LayersService
    ],
    exports: [
        LayerDashboardComponent,
        LayerWorkspaceComponent
    ]
})
export class AdminLayersModule { }
