import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';

import { MatButtonModule as MatButtonModule } from '@angular/material/button';
import { MatCardModule as MatCardModule } from '@angular/material/card';
import { MatChipsModule as MatChipsModule } from '@angular/material/chips';
import { MatPaginatorModule as MatPaginatorModule } from '@angular/material/paginator';
import { MatDialogModule as MatDialogModule } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatSelectModule as MatSelectModule } from '@angular/material/select';
import { MatTooltipModule as MatTooltipModule } from '@angular/material/tooltip';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { MatFormFieldModule as MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule as MatInputModule } from '@angular/material/input';
import { MatCheckboxModule as MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule as MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';

import { AdminBreadcrumbModule } from '../admin-breadcrumb/admin-breadcrumb.module';
import { AdminEventFormModule } from './admin-event-form/admin-event-form.module';

import { EventDetailsComponent } from './event-details/event-details.component';
import { EventDashboardComponent } from './dashboard/event-dashboard.component';
import { EventWorkspaceComponent } from './event-workspace/event-workspace.component';
import { MatOptionModule as MatOptionModule } from '@angular/material/core';
import { EventService } from '../../event/event.service';

@NgModule({
    imports: [
        CommonModule,
        EventDashboardComponent,
        EventDetailsComponent,
        EventWorkspaceComponent,
        FormsModule,
        ReactiveFormsModule,
        RouterModule,
        AdminBreadcrumbModule,
        AdminEventFormModule,
        MatButtonModule,
        MatCardModule,
        MatChipsModule,
        MatPaginatorModule,
        MatDialogModule,
        MatFormFieldModule,
        MatDividerModule,
        MatIconModule,
        MatInputModule,
        MatCheckboxModule,
        MatProgressSpinnerModule,
        MatSelectModule,
        MatOptionModule,
        MatTooltipModule,
        DragDropModule,
        MatListModule,
        MatMenuModule
    ],
    exports: [
        EventDashboardComponent,
        EventDetailsComponent,
        EventWorkspaceComponent
    ],
    providers: [
        EventService
    ]
})
export class AdminEventsModule { }