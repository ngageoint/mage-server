import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { MatBadgeModule } from '@angular/material/badge';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SessionService } from 'src/app/http/session.service';

@Component({
  selector: 'admin-navigation',
  templateUrl: './admin-navigation.component.html',
  styleUrls: ['./admin-navigation.component.scss'],
  standalone: true,
  imports: [
    MatIconModule,
    MatBadgeModule,
    RouterLink,
    RouterLinkActive
  ]
})
export class AdminNavigationComponent {
  private readonly sessionService = inject(SessionService);

  @Input() stateName = '';
  @Input() inactiveUsers: any[] = [];
  @Input() unregisteredDevices: any[] = [];
  @Input() pluginTabs: any[] = [];
  @Output() pluginActiveChange = new EventEmitter<any>();

  identitiesExpanded = true;
  environmentExpanded = true;
  searchExpanded = true;
  securityExpanded = true;
  settingsExpanded = true;
  pluginsExpanded = true;

  pluginIconUrl(plugin: { id: string; icon: { path: string } }): string {
    const url = `/ui_plugins/${plugin.id}/${plugin.icon.path}`;
    const token = this.sessionService.getToken();
    return token ? `${url}?access_token=${encodeURIComponent(token)}` : url;
  }
}
